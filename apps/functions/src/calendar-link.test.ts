import { createHash } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCalendarToken } from "./calendar-link.js";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-1328: a verified person creates, checks and revokes their
 * secret calendar subscription link.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `createCalendarLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. No input. Returns
 *   `{ token, expiresAt }`. The token is returned once and never stored; only
 *   its SHA-256 hex is stored in `calendarLinks/{uid}` with `{ ownerUid,
 *   tokenHash, createdAt, expiresAt }`. Creating another link replaces the
 *   previous one so the old token stops matching. Rate limit: 30 creations per
 *   uid per day in `rateLimits/{key}` with `expiresAt` (Timestamp), updated
 *   atomically; over the limit throws `resource-exhausted`.
 * - `getCalendarLinkStatus`: same region, App Check, database and verified
 *   guard. No input. Returns `{ active, createdAt?, expiresAt? }`, never the
 *   token or its hash.
 * - `revokeCalendarLink`: same region, App Check, database and verified
 *   guard. No input. Deletes `calendarLinks/{uid}` and returns
 *   `{ revoked: boolean }`. Revoking takes effect at once (status becomes
 *   inactive).
 */

type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const RATE_LIMIT_PER_DAY = 30;
const NOW = new Date("2026-12-26T10:00:00.000Z");

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU1328";
const MARKER_OTHER_UID = "MARKER_OTHER_UID_HU1328";

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };
const otherAuth = { uid: MARKER_OTHER_UID, token: { email_verified: true } };

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

function normalizeValue(value: unknown): unknown {
	if (value instanceof Date) return Timestamp.fromDate(value);
	if (Array.isArray(value)) return value.map(normalizeValue);
	if (
		value !== null &&
		typeof value === "object" &&
		!(value instanceof Timestamp) &&
		Object.getPrototypeOf(value) === Object.prototype
	) {
		const out: Doc = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = normalizeValue(v);
		}
		return out;
	}
	return value;
}

function cloneDoc(doc: Doc): Doc {
	const out: Doc = {};
	for (const [k, v] of Object.entries(doc)) {
		out[k] = normalizeValue(v);
	}
	return out;
}

function toMillis(value: unknown): number {
	if (value instanceof Timestamp) return value.toMillis();
	if (value instanceof Date) return value.getTime();
	if (typeof value === "string") {
		const parsed = Date.parse(value);
		return Number.isNaN(parsed) ? Number.NaN : parsed;
	}
	if (typeof value === "number" && Number.isFinite(value)) return value;
	return Number.NaN;
}

function createFakeDb(initial: Record<string, Doc> = {}) {
	const docs = new Map<string, Doc>();
	const versions = new Map<string, number>();
	let autoId = 0;
	let failLinkWriteError: Error | undefined;
	let transactionCount = 0;

	for (const [path, data] of Object.entries(initial)) {
		docs.set(path, cloneDoc(data));
		versions.set(path, 1);
	}

	const getVersion = (path: string) => versions.get(path) ?? 0;

	const writeDoc = (path: string, data: Doc) => {
		if (failLinkWriteError && path.startsWith("calendarLinks/")) {
			throw failLinkWriteError;
		}
		docs.set(path, cloneDoc(data));
		versions.set(path, getVersion(path) + 1);
	};

	const deleteDoc = (path: string) => {
		docs.delete(path);
		versions.set(path, getVersion(path) + 1);
	};

	const makeSnapshot = (path: string) => {
		const data = docs.get(path);
		return {
			id: path.split("/").pop() ?? "",
			exists: data !== undefined,
			data: () => (data ? cloneDoc(data) : undefined),
			get: (field: string) => (data ? data[field] : undefined),
		};
	};

	const makeRef = (path: string) => ({
		id: path.split("/").pop() ?? "",
		path,
		get: async () => {
			await Promise.resolve();
			return makeSnapshot(path);
		},
		set: async (data: Doc, options?: { merge?: boolean }) => {
			await Promise.resolve();
			if (options?.merge) {
				writeDoc(path, { ...(docs.get(path) ?? {}), ...data });
			} else {
				writeDoc(path, data);
			}
		},
		update: async (data: Doc) => {
			await Promise.resolve();
			const existing = docs.get(path);
			if (!existing) throw new Error(`No document at ${path}`);
			writeDoc(path, { ...existing, ...data });
		},
		delete: async () => {
			await Promise.resolve();
			deleteDoc(path);
		},
	});

	const runTransaction = async <T>(
		fn: (tx: {
			get(
				ref: ReturnType<typeof makeRef>,
			): Promise<ReturnType<typeof makeSnapshot>>;
			set(
				ref: ReturnType<typeof makeRef>,
				data: Doc,
				options?: { merge?: boolean },
			): unknown;
			update(ref: ReturnType<typeof makeRef>, data: Doc): unknown;
			delete(ref: ReturnType<typeof makeRef>): unknown;
		}) => Promise<T>,
	): Promise<T> => {
		transactionCount += 1;
		for (let attempt = 0; attempt < 200; attempt += 1) {
			const reads = new Map<string, number>();
			const pending: Array<() => void> = [];
			const tx = {
				get: async (ref: ReturnType<typeof makeRef>) => {
					await Promise.resolve();
					if (!reads.has(ref.path)) {
						reads.set(ref.path, getVersion(ref.path));
					}
					return makeSnapshot(ref.path);
				},
				set: (
					ref: ReturnType<typeof makeRef>,
					data: Doc,
					options?: { merge?: boolean },
				) => {
					pending.push(() => {
						if (options?.merge) {
							writeDoc(ref.path, { ...(docs.get(ref.path) ?? {}), ...data });
						} else {
							writeDoc(ref.path, data);
						}
					});
					return tx;
				},
				update: (ref: ReturnType<typeof makeRef>, data: Doc) => {
					pending.push(() => {
						const existing = docs.get(ref.path);
						if (!existing) throw new Error(`No document at ${ref.path}`);
						writeDoc(ref.path, { ...existing, ...data });
					});
					return tx;
				},
				delete: (ref: ReturnType<typeof makeRef>) => {
					pending.push(() => deleteDoc(ref.path));
					return tx;
				},
			};

			const result = await fn(tx);
			let conflicted = false;
			for (const [path, version] of reads) {
				if (getVersion(path) !== version) {
					conflicted = true;
					break;
				}
			}
			if (conflicted) continue;
			for (const apply of pending) apply();
			return result;
		}
		throw new Error("Transaction aborted after maximum retries");
	};

	const db = {
		doc: makeRef,
		collection: (name: string) => ({
			doc: (id?: string) => makeRef(`${name}/${id ?? `auto-${++autoId}`}`),
		}),
		runTransaction,
	};

	const entriesIn = (prefix: string): Array<[string, Doc]> =>
		Array.from(docs.entries()).filter(([path]) => path.startsWith(prefix));

	return {
		db: db as unknown as Firestore,
		docs,
		entriesIn,
		getTransactionCount: () => transactionCount,
		setFailLinkWrite: (error: Error | undefined) => {
			failLinkWriteError = error;
		},
	};
}

const hoisted = vi.hoisted(() => {
	const entries = new Map<unknown, CallableEntry>();
	const databases: Array<string | undefined> = [];
	const state: { current?: ReturnType<typeof createFakeDb> } = {};
	const onCall = vi.fn((options: Doc, handler: CallableHandler) => {
		const entry: CallableEntry = { options, handler };
		entries.set(entry, entry);
		return entry;
	});
	const proxy = {
		doc: (path: string) => state.current?.db.doc(path),
		collection: (name: string) => state.current?.db.collection(name),
		runTransaction: (fn: never) => state.current?.db.runTransaction(fn),
	} as unknown as Firestore;
	const auth = {
		getUser: vi.fn(async (uid: string) => ({ uid, disabled: false })),
	};
	const getAuth = vi.fn(() => auth);
	return { entries, databases, state, proxy, onCall, auth, getAuth };
});

vi.mock("firebase-functions/v2/https", async (original) => ({
	...(await original<object>()),
	onCall: hoisted.onCall,
}));

vi.mock("firebase-admin/firestore", async (original) => ({
	...(await original<object>()),
	getFirestore: vi.fn((_app?: unknown, databaseId?: string) => {
		hoisted.databases.push(databaseId);
		return hoisted.proxy;
	}),
}));

vi.mock("firebase-admin/auth", async (original) => ({
	...(await original<object>()),
	getAuth: hoisted.getAuth,
}));

async function loadCallables(): Promise<{
	createCalendarLink: CallableEntry | undefined;
	getCalendarLinkStatus: CallableEntry | undefined;
	revokeCalendarLink: CallableEntry | undefined;
}> {
	const mod = (await import("./index.js")) as Doc;
	return {
		createCalendarLink: hoisted.entries.get(mod["createCalendarLink"]),
		getCalendarLinkStatus: hoisted.entries.get(mod["getCalendarLinkStatus"]),
		revokeCalendarLink: hoisted.entries.get(mod["revokeCalendarLink"]),
	};
}

async function captureError(
	promise: Promise<unknown>,
): Promise<[string, string, unknown] | null> {
	try {
		await promise;
		return null;
	} catch (error) {
		if (error instanceof HttpsError) {
			return [error.code, error.message, error.details];
		}
		return [
			"other",
			error instanceof Error ? error.message : String(error),
			undefined,
		];
	}
}

function formatLogArg(arg: unknown): string {
	if (arg instanceof Error) return `${arg.message} ${arg.stack ?? ""}`;
	try {
		return JSON.stringify(arg);
	} catch {
		return String(arg);
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	hoisted.databases.length = 0;
	hoisted.state.current = createFakeDb();
	hoisted.auth.getUser.mockReset();
	hoisted.auth.getUser.mockImplementation(async (uid: string) => ({
		uid,
		disabled: false,
	}));
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
describe("HU-1328 calendar link callables configuration", () => {
	it("registers create/get/revoke with App Check in EU on database planu", async () => {
		const { createCalendarLink, getCalendarLinkStatus, revokeCalendarLink } =
			await loadCallables();

		expect(createCalendarLink).toBeDefined();
		expect(createCalendarLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(createCalendarLink?.options["enforceAppCheck"]).toBe(true);
		expect(getCalendarLinkStatus).toBeDefined();
		expect(getCalendarLinkStatus?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(getCalendarLinkStatus?.options["enforceAppCheck"]).toBe(true);
		expect(revokeCalendarLink).toBeDefined();
		expect(revokeCalendarLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(revokeCalendarLink?.options["enforceAppCheck"]).toBe(true);

		if (createCalendarLink && getCalendarLinkStatus && revokeCalendarLink) {
			await createCalendarLink.handler({ auth: ownerAuth, data: {} });
			await getCalendarLinkStatus.handler({ auth: ownerAuth, data: {} });
			await revokeCalendarLink.handler({ auth: ownerAuth, data: {} });
		}

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-1328 verified account required", () => {
	it("requires authentication and strictly verified email before touching Firestore", async () => {
		const { createCalendarLink, getCalendarLinkStatus, revokeCalendarLink } =
			await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		expect(getCalendarLinkStatus).toBeDefined();
		expect(revokeCalendarLink).toBeDefined();
		if (
			!createCalendarLink ||
			!getCalendarLinkStatus ||
			!revokeCalendarLink ||
			!fakeDb
		) {
			return;
		}

		for (const callable of [
			createCalendarLink,
			getCalendarLinkStatus,
			revokeCalendarLink,
		]) {
			const unauthenticated = await captureError(
				callable.handler({ auth: undefined, data: {} }),
			);
			expect(unauthenticated?.[0]).toBe("unauthenticated");
		}

		for (const verified of [undefined, false, "true"]) {
			const auth = {
				uid: MARKER_OWNER_UID,
				token: { email_verified: verified },
			};
			for (const callable of [
				createCalendarLink,
				getCalendarLinkStatus,
				revokeCalendarLink,
			]) {
				const error = await captureError(callable.handler({ auth, data: {} }));
				expect(error?.[0]).toBe("permission-denied");
			}
		}

		expect(fakeDb.entriesIn("calendarLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("rejects a disabled or deleted account before creating, reading status or revoking", async () => {
		const { createCalendarLink, getCalendarLinkStatus, revokeCalendarLink } =
			await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		expect(getCalendarLinkStatus).toBeDefined();
		expect(revokeCalendarLink).toBeDefined();
		if (
			!createCalendarLink ||
			!getCalendarLinkStatus ||
			!revokeCalendarLink ||
			!fakeDb
		) {
			return;
		}

		hoisted.auth.getUser.mockImplementation(async (uid: string) => ({
			uid,
			disabled: true,
		}));
		for (const callable of [
			createCalendarLink,
			getCalendarLinkStatus,
			revokeCalendarLink,
		]) {
			const error = await captureError(
				callable.handler({ auth: ownerAuth, data: {} }),
			);
			expect(error?.[0]).toBe("permission-denied");
		}
		expect(fakeDb.entriesIn("calendarLinks/")).toHaveLength(0);

		hoisted.auth.getUser.mockImplementation(async () => {
			const error = new Error("not found") as Error & { code?: string };
			error.code = "auth/user-not-found";
			throw error;
		});
		for (const callable of [
			createCalendarLink,
			getCalendarLinkStatus,
			revokeCalendarLink,
		]) {
			const error = await captureError(
				callable.handler({ auth: ownerAuth, data: {} }),
			);
			expect(error?.[0]).toBe("unauthenticated");
		}
		expect(fakeDb.entriesIn("calendarLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-1328 createCalendarLink", () => {
	it("creates a token once, stores only its hash and never logs the secret", async () => {
		const { createCalendarLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		if (!createCalendarLink || !fakeDb) return;

		const logSpy = vi.spyOn(console, "log");
		const warnSpy = vi.spyOn(console, "warn");
		const errorSpy = vi.spyOn(console, "error");
		const infoSpy = vi.spyOn(console, "info");

		const result = (await createCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;

		const logged = [
			...logSpy.mock.calls,
			...warnSpy.mock.calls,
			...errorSpy.mock.calls,
			...infoSpy.mock.calls,
		]
			.flat()
			.map(formatLogArg)
			.join("\n");

		expect(typeof result["token"]).toBe("string");
		const token = result["token"] as string;
		expect(token.length).toBeGreaterThan(10);
		expect(typeof result["expiresAt"]).toBe("string");
		expect(logged.includes(token)).toBe(false);

		const links = fakeDb.entriesIn("calendarLinks/");
		expect(links).toHaveLength(1);
		const [path, link] = links[0] as [string, Doc];
		expect(path).toBe(`calendarLinks/${MARKER_OWNER_UID}`);
		expect(link["ownerUid"]).toBe(MARKER_OWNER_UID);
		expect(link["tokenHash"]).toBe(sha256Hex(token));
		expect(link["token"]).toBeUndefined();
		expect(toMillis(link["createdAt"])).toBe(NOW.getTime());
		expect(toMillis(link["expiresAt"])).toBeGreaterThan(NOW.getTime());
	});

	it("creating another link invalidates the previous one and keeps one record", async () => {
		const { createCalendarLink, getCalendarLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		expect(getCalendarLinkStatus).toBeDefined();
		if (!createCalendarLink || !getCalendarLinkStatus || !fakeDb) return;

		const first = (await createCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;
		const firstToken = first["token"] as string;

		vi.setSystemTime(new Date(NOW.getTime() + 60_000));
		const second = (await createCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;
		const secondToken = second["token"] as string;

		expect(secondToken).not.toBe(firstToken);
		const links = fakeDb.entriesIn("calendarLinks/");
		expect(links).toHaveLength(1);
		const [, link] = links[0] as [string, Doc];
		expect(link["tokenHash"]).toBe(sha256Hex(secondToken));
		expect(link["tokenHash"]).not.toBe(sha256Hex(firstToken));

		const status = (await getCalendarLinkStatus.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;
		expect(status["active"]).toBe(true);
		expect(status["token"]).toBeUndefined();
		expect(status["tokenHash"]).toBeUndefined();
	});

	it("enforces a 30-creation daily limit per uid atomically and does not replace the stored hash on a refused call", async () => {
		const { createCalendarLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		if (!createCalendarLink || !fakeDb) return;

		let lastToken = "";
		for (let i = 0; i < RATE_LIMIT_PER_DAY; i += 1) {
			const result = (await createCalendarLink.handler({
				auth: ownerAuth,
				data: {},
			})) as Doc;
			lastToken = result["token"] as string;
		}

		const linkAfterLimit = fakeDb.docs.get(
			`calendarLinks/${MARKER_OWNER_UID}`,
		) as Doc;
		expect(linkAfterLimit["tokenHash"]).toBe(sha256Hex(lastToken));

		const refused = await captureError(
			createCalendarLink.handler({ auth: ownerAuth, data: {} }),
		);
		expect(refused?.[0]).toBe("resource-exhausted");

		const linkAfterRefusal = fakeDb.docs.get(
			`calendarLinks/${MARKER_OWNER_UID}`,
		) as Doc;
		expect(linkAfterRefusal["tokenHash"]).toBe(sha256Hex(lastToken));

		const limits = fakeDb.entriesIn("rateLimits/");
		expect(limits.length).toBe(1);
		const [limitPath, limit] = limits[0] as [string, Doc];
		expect(limitPath).toContain(MARKER_OWNER_UID);
		expect(limitPath).toContain("2026-12-26");
		expect(limit["count"]).toBe(RATE_LIMIT_PER_DAY);
		expect(toMillis(limit["expiresAt"])).toBe(
			Date.parse("2026-12-27T00:00:00.000Z"),
		);

		const other = (await createCalendarLink.handler({
			auth: otherAuth,
			data: {},
		})) as Doc;
		expect(typeof other["token"]).toBe("string");
	});

	it("keeps the previous link when storing the replacement fails and counts the attempt", async () => {
		const { createCalendarLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		if (!createCalendarLink || !fakeDb) return;

		const first = (await createCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;
		const firstToken = first["token"] as string;

		fakeDb.setFailLinkWrite(new Error("boom"));
		const failed = await captureError(
			createCalendarLink.handler({ auth: ownerAuth, data: {} }),
		);
		expect(failed).not.toBeNull();

		fakeDb.setFailLinkWrite(undefined);
		const link = fakeDb.docs.get(`calendarLinks/${MARKER_OWNER_UID}`) as Doc;
		expect(link["tokenHash"]).toBe(sha256Hex(firstToken));

		const limits = fakeDb
			.entriesIn("rateLimits/")
			.filter(([path]) => path.includes(MARKER_OWNER_UID));
		expect(limits).toHaveLength(1);
		const [, limit] = limits[0] as [string, Doc];
		expect(limit["count"]).toBe(2);
	});

	it("does not leave an active link when creation races with revoke or account deletion", async () => {
		const { createCalendarLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		if (!createCalendarLink || !fakeDb) return;

		// Race with revoke: after the revocation marker is read, revoke lands
		// before the transactional save. The save must refuse and no link remain.
		hoisted.auth.getUser.mockImplementationOnce(async (uid: string) => {
			await fakeDb.db
				.doc(`rateLimits/calendarLinkRevoked_${uid}`)
				.set({ count: 1, expiresAt: new Date(NOW.getTime() + 86_400_000) });
			fakeDb.docs.delete(`calendarLinks/${uid}`);
			return { uid, disabled: false };
		});
		const racedWithRevoke = await captureError(
			createCalendarLink.handler({ auth: ownerAuth, data: {} }),
		);
		expect(racedWithRevoke?.[0]).toBe("aborted");
		expect(
			fakeDb.docs.get(`calendarLinks/${MARKER_OWNER_UID}`),
		).toBeUndefined();

		// Race with account deletion: the account disappears after the link was
		// written, so creation must fail and remove the link it just stored.
		let accountChecks = 0;
		hoisted.auth.getUser.mockImplementation(async (uid: string) => {
			accountChecks += 1;
			if (accountChecks >= 2) {
				const error = new Error("not found") as Error & { code?: string };
				error.code = "auth/user-not-found";
				throw error;
			}
			return { uid, disabled: false };
		});
		const racedWithDeletion = await captureError(
			createCalendarLink.handler({ auth: ownerAuth, data: {} }),
		);
		expect(racedWithDeletion?.[0]).toBe("unauthenticated");
		expect(
			fakeDb.docs.get(`calendarLinks/${MARKER_OWNER_UID}`),
		).toBeUndefined();
	});
});
describe("HU-1328 getCalendarLinkStatus", () => {
	it("reports inactive when no link exists and never exposes hash or token", async () => {
		const { getCalendarLinkStatus } = await loadCallables();
		expect(getCalendarLinkStatus).toBeDefined();
		if (!getCalendarLinkStatus) return;

		const status = (await getCalendarLinkStatus.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;

		expect(status["active"]).toBe(false);
		expect(status["token"]).toBeUndefined();
		expect(status["tokenHash"]).toBeUndefined();
	});

	it("reports active with timestamps for the owner's link", async () => {
		const { createCalendarLink, getCalendarLinkStatus } = await loadCallables();
		expect(createCalendarLink).toBeDefined();
		expect(getCalendarLinkStatus).toBeDefined();
		if (!createCalendarLink || !getCalendarLinkStatus) return;

		await createCalendarLink.handler({ auth: ownerAuth, data: {} });
		const status = (await getCalendarLinkStatus.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;

		expect(status["active"]).toBe(true);
		expect(toMillis(status["createdAt"])).toBe(NOW.getTime());
		expect(toMillis(status["expiresAt"])).toBeGreaterThan(NOW.getTime());
		expect(status["token"]).toBeUndefined();
		expect(status["tokenHash"]).toBeUndefined();
	});
});

describe("HU-1328 calendar link token format", () => {
	it("accepts only the generated token format", () => {
		const valid = "MARKER_TOKEN_HU1329_FEED0000000000000000000";
		expect(isCalendarToken(valid)).toBe(true);
		expect(isCalendarToken("MARKER_MALFORMED_TOKEN")).toBe(false);
		expect(isCalendarToken("")).toBe(false);
		expect(isCalendarToken(undefined)).toBe(false);
	});
});

describe("HU-1328 revokeCalendarLink", () => {
	it("revokes the link, takes effect at once and reports inactive status", async () => {
		const { createCalendarLink, getCalendarLinkStatus, revokeCalendarLink } =
			await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		expect(getCalendarLinkStatus).toBeDefined();
		expect(revokeCalendarLink).toBeDefined();
		if (
			!createCalendarLink ||
			!getCalendarLinkStatus ||
			!revokeCalendarLink ||
			!fakeDb
		) {
			return;
		}

		await createCalendarLink.handler({ auth: ownerAuth, data: {} });
		const result = (await revokeCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;

		expect(result["revoked"]).toBe(true);
		expect(fakeDb.entriesIn("calendarLinks/")).toHaveLength(0);

		const status = (await getCalendarLinkStatus.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;
		expect(status["active"]).toBe(false);
	});

	it("returns revoked false when no link exists and does not touch other users", async () => {
		const { createCalendarLink, revokeCalendarLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createCalendarLink).toBeDefined();
		expect(revokeCalendarLink).toBeDefined();
		if (!createCalendarLink || !revokeCalendarLink || !fakeDb) return;

		await createCalendarLink.handler({ auth: otherAuth, data: {} });

		const result = (await revokeCalendarLink.handler({
			auth: ownerAuth,
			data: {},
		})) as Doc;

		expect(result["revoked"]).toBe(false);
		const otherLink = fakeDb.docs.get(`calendarLinks/${MARKER_OTHER_UID}`);
		expect(otherLink).toBeDefined();
	});
});
