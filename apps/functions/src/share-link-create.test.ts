import { createHash } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-982: owner creates and regenerates a share link, and reads
 * its status.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `createShareLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. Input `{ eventId }`.
 *   Returns `{ token, expiresAt }`. Stores only SHA-256 hex in
 *   `eventShareLinks/{eventId}` with `{ eventId, ownerUid, tokenHash,
 *   createdAt, expiresAt }` (`expiresAt = createdAt + 30 days`). Rate limit:
 *   30 creations per `uid` per day in `rateLimits/{key}` with `expiresAt`
 *   (`Timestamp`), updated atomically; over the limit throws
 *   `resource-exhausted`.
 * - `getShareLinkStatus`: `onCall` with the same region, App Check, database
 *   and owner-only guards. Input `{ eventId }`. Returns
 *   `{ active, createdAt?, expiresAt? }`, never `tokenHash` or `token`.
 */

type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const DAY_MS = 86_400_000;
const TTL_MS = 30 * DAY_MS;
const RATE_LIMIT_PER_DAY = 30;
const NOW = new Date("2026-12-26T10:00:00.000Z");

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU982";
const MARKER_OTHER_OWNER_UID = "MARKER_OTHER_OWNER_HU982";
const MARKER_EDITOR_UID = "MARKER_EDITOR_UID_HU982";
const MARKER_VIEWER_UID = "MARKER_VIEWER_UID_HU982";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU982";
const MARKER_FOREIGN_EVENT_ID = "MARKER_FOREIGN_EVENT_HU982";

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };
const otherOwnerAuth = {
	uid: MARKER_OTHER_OWNER_UID,
	token: { email_verified: true },
};
const editorAuth = { uid: MARKER_EDITOR_UID, token: { email_verified: true } };
const viewerAuth = { uid: MARKER_VIEWER_UID, token: { email_verified: true } };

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
		if (failLinkWriteError && path.startsWith("eventShareLinks/")) {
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

function seedEvents(): Record<string, Doc> {
	return {
		[`events/${MARKER_EVENT_ID}`]: {
			userId: MARKER_OWNER_UID,
			memberIds: [MARKER_OWNER_UID, MARKER_EDITOR_UID, MARKER_VIEWER_UID],
			roles: {
				[MARKER_EDITOR_UID]: "editor",
				[MARKER_VIEWER_UID]: "viewer",
			},
		},
		[`events/${MARKER_FOREIGN_EVENT_ID}`]: {
			userId: MARKER_OTHER_OWNER_UID,
			memberIds: [MARKER_OTHER_OWNER_UID],
			roles: {},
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
	return { entries, databases, state, proxy, onCall };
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

async function loadCallables(): Promise<{
	createShareLink: CallableEntry | undefined;
	getShareLinkStatus: CallableEntry | undefined;
}> {
	const mod = (await import("./index.js")) as Doc;
	return {
		createShareLink: hoisted.entries.get(mod["createShareLink"]),
		getShareLinkStatus: hoisted.entries.get(mod["getShareLinkStatus"]),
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
	hoisted.state.current = createFakeDb(seedEvents());
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("HU-982 share link callables configuration", () => {
	it("registers createShareLink and getShareLinkStatus with App Check in EU on database planu", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();

		expect(createShareLink).toBeDefined();
		expect(createShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(createShareLink?.options["enforceAppCheck"]).toBe(true);
		expect(getShareLinkStatus).toBeDefined();
		expect(getShareLinkStatus?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(getShareLinkStatus?.options["enforceAppCheck"]).toBe(true);

		if (createShareLink && getShareLinkStatus) {
			await createShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID },
			});
			await getShareLinkStatus.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID },
			});
		}

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-982 guards and ownership", () => {
	it("requires authentication and strictly verified email before touching Firestore", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus || !fakeDb) return;

		const data = { eventId: MARKER_EVENT_ID };

		expect(
			(
				await captureError(createShareLink.handler({ auth: undefined, data }))
			)?.[0],
		).toBe("unauthenticated");
		expect(
			(
				await captureError(
					getShareLinkStatus.handler({ auth: undefined, data }),
				)
			)?.[0],
		).toBe("unauthenticated");

		for (const verified of [undefined, false, "true"]) {
			const auth = {
				uid: MARKER_OWNER_UID,
				token: { email_verified: verified },
			};
			expect(
				(await captureError(createShareLink.handler({ auth, data })))?.[0],
			).toBe("permission-denied");
			expect(
				(await captureError(getShareLinkStatus.handler({ auth, data })))?.[0],
			).toBe("permission-denied");
		}

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("rejects invalid eventId payloads with invalid-argument", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus || !fakeDb) return;

		const badInputs: unknown[] = [
			null,
			undefined,
			"plain-string",
			{},
			{ eventId: "" },
			{ eventId: "   " },
			{ eventId: 42 },
			{ eventId: "a/b" },
		];

		for (const data of badInputs) {
			expect(
				(
					await captureError(createShareLink.handler({ auth: ownerAuth, data }))
				)?.[0],
			).toBe("invalid-argument");
			expect(
				(
					await captureError(
						getShareLinkStatus.handler({ auth: ownerAuth, data }),
					)
				)?.[0],
			).toBe("invalid-argument");
		}

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("returns the same error for missing, foreign, editor and viewer callers on both callables", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus || !fakeDb) return;

		const missingCreate = await captureError(
			createShareLink.handler({
				auth: ownerAuth,
				data: { eventId: "does-not-exist" },
			}),
		);
		const foreignCreate = await captureError(
			createShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_FOREIGN_EVENT_ID },
			}),
		);
		const editorCreate = await captureError(
			createShareLink.handler({
				auth: editorAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		const viewerCreate = await captureError(
			createShareLink.handler({
				auth: viewerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);

		expect(missingCreate?.[0]).toBe("permission-denied");
		expect(foreignCreate).toEqual(missingCreate);
		expect(editorCreate).toEqual(missingCreate);
		expect(viewerCreate).toEqual(missingCreate);

		const missingStatus = await captureError(
			getShareLinkStatus.handler({
				auth: ownerAuth,
				data: { eventId: "does-not-exist" },
			}),
		);
		const foreignStatus = await captureError(
			getShareLinkStatus.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_FOREIGN_EVENT_ID },
			}),
		);
		const editorStatus = await captureError(
			getShareLinkStatus.handler({
				auth: editorAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		const viewerStatus = await captureError(
			getShareLinkStatus.handler({
				auth: viewerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);

		expect(missingStatus?.[0]).toBe("permission-denied");
		expect(foreignStatus).toEqual(missingStatus);
		expect(editorStatus).toEqual(missingStatus);
		expect(viewerStatus).toEqual(missingStatus);

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-982 token creation, storage and regeneration", () => {
	it("creates a 256-bit base64url token, stores only its SHA-256 hash and expires in 30 days", async () => {
		const { createShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		if (!createShareLink || !fakeDb) return;

		const result = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;

		const expectedExpiresMs = NOW.getTime() + TTL_MS;
		const token = result["token"];

		expect(Object.keys(result).sort()).toEqual(["expiresAt", "token"]);
		expect(typeof token).toBe("string");
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(Buffer.from(token as string, "base64url").length).toBe(32);
		expect(toMillis(result["expiresAt"])).toBe(expectedExpiresMs);

		const stored = fakeDb.docs.get(`eventShareLinks/${MARKER_EVENT_ID}`);
		expect(stored).toBeDefined();
		expect(Object.keys(stored ?? {}).sort()).toEqual([
			"createdAt",
			"eventId",
			"expiresAt",
			"ownerUid",
			"tokenHash",
		]);
		expect(stored?.["eventId"]).toBe(MARKER_EVENT_ID);
		expect(stored?.["ownerUid"]).toBe(MARKER_OWNER_UID);
		expect(stored?.["tokenHash"]).toBe(sha256Hex(token as string));
		expect(toMillis(stored?.["createdAt"])).toBe(NOW.getTime());
		expect(toMillis(stored?.["expiresAt"])).toBe(expectedExpiresMs);
		expect(JSON.stringify(stored)).not.toContain(token as string);
	});

	it("regenerates by overwriting eventShareLinks/{eventId}, invalidating the previous token", async () => {
		const { createShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		if (!createShareLink || !fakeDb) return;

		const first = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		const firstToken = first["token"] as string;
		const firstHash = sha256Hex(firstToken);

		const later = new Date(NOW.getTime() + 2 * DAY_MS);
		vi.setSystemTime(later);

		const second = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		const secondToken = second["token"] as string;
		const secondHash = sha256Hex(secondToken);

		expect(secondToken).not.toBe(firstToken);
		expect(toMillis(second["expiresAt"])).toBe(later.getTime() + TTL_MS);

		const stored = fakeDb.docs.get(`eventShareLinks/${MARKER_EVENT_ID}`);
		expect(stored?.["tokenHash"]).toBe(secondHash);
		expect(stored?.["tokenHash"]).not.toBe(firstHash);
		expect(toMillis(stored?.["createdAt"])).toBe(later.getTime());
		expect(toMillis(stored?.["expiresAt"])).toBe(later.getTime() + TTL_MS);
		expect(JSON.stringify(stored)).not.toContain(firstToken);
		expect(JSON.stringify(stored)).not.toContain(secondToken);
	});
});

describe("HU-982 rate limiting", () => {
	it("allows 30 creations per uid per day in rateLimits with Timestamp expiresAt, resets next day, and isolates uids", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus || !fakeDb) return;

		let lastToken = "";
		for (let i = 0; i < RATE_LIMIT_PER_DAY; i += 1) {
			const res = (await createShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID },
			})) as Doc;
			lastToken = res["token"] as string;
		}

		const rateDocs = fakeDb.entriesIn("rateLimits/");
		expect(rateDocs.length).toBeGreaterThan(0);
		for (const [, doc] of rateDocs) {
			expect(doc["expiresAt"]).toBeInstanceOf(Timestamp);
			expect((doc["expiresAt"] as Timestamp).toMillis()).toBeGreaterThan(
				NOW.getTime(),
			);
		}

		const savedHashBeforeCap = fakeDb.docs.get(
			`eventShareLinks/${MARKER_EVENT_ID}`,
		)?.["tokenHash"];
		expect(savedHashBeforeCap).toBe(sha256Hex(lastToken));

		const overLimit = await captureError(
			createShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		expect(overLimit?.[0]).toBe("resource-exhausted");
		expect(
			fakeDb.docs.get(`eventShareLinks/${MARKER_EVENT_ID}`)?.["tokenHash"],
		).toBe(savedHashBeforeCap);

		const statusWhileCapped = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(statusWhileCapped["active"]).toBe(true);

		const otherOwnerRes = (await createShareLink.handler({
			auth: otherOwnerAuth,
			data: { eventId: MARKER_FOREIGN_EVENT_ID },
		})) as Doc;
		expect(typeof otherOwnerRes["token"]).toBe("string");

		vi.setSystemTime(new Date(NOW.getTime() + DAY_MS));
		const nextDayRes = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(typeof nextDayRes["token"]).toBe("string");
		expect(nextDayRes["token"]).not.toBe(lastToken);
	});

	it("enforces the 30-per-day cap atomically under concurrent calls", async () => {
		const { createShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		if (!createShareLink || !fakeDb) return;

		const totalCalls = RATE_LIMIT_PER_DAY + 5;
		const outcomes = await Promise.allSettled(
			Array.from({ length: totalCalls }, () =>
				createShareLink.handler({
					auth: ownerAuth,
					data: { eventId: MARKER_EVENT_ID },
				}),
			),
		);

		const succeeded = outcomes.filter((o) => o.status === "fulfilled");
		const rejected = outcomes.filter((o) => o.status === "rejected");
		const rejectedCodes = rejected.map((o) =>
			o.reason instanceof HttpsError ? o.reason.code : "other",
		);

		expect(succeeded).toHaveLength(RATE_LIMIT_PER_DAY);
		expect(rejected).toHaveLength(5);
		expect(rejectedCodes.every((c) => c === "resource-exhausted")).toBe(true);
		expect(fakeDb.getTransactionCount()).toBeGreaterThanOrEqual(totalCalls);
	});
});

describe("HU-982 getShareLinkStatus", () => {
	it("reports inactive before creation, active with timestamps before expiry, inactive at expiry, and never returns tokenHash", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus) return;

		const initial = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(initial["active"]).toBe(false);
		expect(initial).not.toHaveProperty("tokenHash");
		expect(initial).not.toHaveProperty("token");

		await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		});

		const expectedExpiresMs = NOW.getTime() + TTL_MS;
		const active = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(active["active"]).toBe(true);
		expect(toMillis(active["createdAt"])).toBe(NOW.getTime());
		expect(toMillis(active["expiresAt"])).toBe(expectedExpiresMs);
		expect(active).not.toHaveProperty("tokenHash");
		expect(active).not.toHaveProperty("token");

		vi.setSystemTime(new Date(expectedExpiresMs - 1));
		const almostExpired = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(almostExpired["active"]).toBe(true);
		expect(almostExpired).not.toHaveProperty("tokenHash");

		vi.setSystemTime(new Date(expectedExpiresMs));
		const expired = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(expired["active"]).toBe(false);
		expect(expired).not.toHaveProperty("tokenHash");
		expect(expired).not.toHaveProperty("token");
	});
});

describe("HU-982 token secrecy in logs", () => {
	it("never logs the raw token or tokenHash on create, regenerate, status, refusal or write failure", async () => {
		const { createShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(createShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!createShareLink || !getShareLinkStatus || !fakeDb) return;

		const levels = ["debug", "info", "warn", "error", "log"] as const;
		const spies = levels.flatMap((level) => [
			vi.spyOn(logger, level).mockImplementation(() => {}),
			vi.spyOn(console, level).mockImplementation(() => {}),
		]);

		const first = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		const second = (await createShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		});
		await createShareLink
			.handler({ auth: editorAuth, data: { eventId: MARKER_EVENT_ID } })
			.catch(() => {});

		fakeDb.setFailLinkWrite(new Error("firestore unavailable"));
		await createShareLink
			.handler({ auth: ownerAuth, data: { eventId: MARKER_EVENT_ID } })
			.catch(() => {});
		fakeDb.setFailLinkWrite(undefined);

		const firstToken = first["token"] as string;
		const secondToken = second["token"] as string;
		const logged = spies
			.flatMap((spy) => spy.mock.calls)
			.flat()
			.map(formatLogArg)
			.join(" ");

		expect(firstToken.length).toBe(43);
		expect(secondToken.length).toBe(43);
		expect(logged).not.toContain(firstToken);
		expect(logged).not.toContain(secondToken);
		expect(logged).not.toContain(sha256Hex(firstToken));
		expect(logged).not.toContain(sha256Hex(secondToken));
	});
});
