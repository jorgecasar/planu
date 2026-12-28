import { createHash, randomBytes } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const DAY_MS = 86_400_000;
const TTL_MS = 30 * DAY_MS;
const MINUTE_MS = 60_000;
const PREVIEWS_PER_MINUTE = 3;
const MAX_TOKEN_LENGTH = 128;
const NOW = new Date("2026-12-26T10:00:00.000Z");

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU985";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU985";
const MARKER_FOREIGN_EVENT_ID = "MARKER_FOREIGN_EVENT_HU985";
const MARKER_TITLE = "MARKER_TITLE_HU985";
const MARKER_OWNER_NAME = "MARKER_OWNER_NAME_HU985";

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

const newToken = (): string => randomBytes(32).toString("base64url");

function createFakeDb(initial: Record<string, Doc> = {}) {
	const docs = new Map<string, Doc>();
	const versions = new Map<string, number>();
	let autoId = 0;
	let transactionCount = 0;

	for (const [path, data] of Object.entries(initial)) {
		docs.set(path, data);
		versions.set(path, 1);
	}

	const getVersion = (path: string) => versions.get(path) ?? 0;

	const writeDoc = (path: string, data: Doc) => {
		docs.set(path, data);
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
			data: () => data,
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
							writeDoc(ref.path, {
								...(docs.get(ref.path) ?? {}),
								...data,
							});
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
	};
}

function seedLink(
	fakeDb: ReturnType<typeof createFakeDb>,
	overrides: Doc = {},
): { token: string; tokenHash: string } {
	const token = newToken();
	const tokenHash = sha256Hex(token);
	const expiresAt = new Date(NOW.getTime() + TTL_MS);
	const eventId = (overrides["eventId"] ?? MARKER_EVENT_ID) as string;
	fakeDb.docs.set(`eventShareLinks/${eventId}`, {
		eventId,
		ownerUid: MARKER_OWNER_UID,
		tokenHash,
		createdAt: Timestamp.fromDate(NOW),
		expiresAt: Timestamp.fromDate(expiresAt),
		...overrides,
	});
	return { token, tokenHash };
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
	previewShareLink: CallableEntry | undefined;
}> {
	const mod = (await import("./index.js")) as Doc;
	return {
		previewShareLink: hoisted.entries.get(mod["previewShareLink"]),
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

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	hoisted.databases.length = 0;
	hoisted.state.current = createFakeDb();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("HU-985 preview callable configuration", () => {
	it("registers previewShareLink with App Check in EU on database planu", async () => {
		const { previewShareLink } = await loadCallables();

		expect(previewShareLink).toBeDefined();
		expect(previewShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(previewShareLink?.options["enforceAppCheck"]).toBe(true);

		await captureError(
			previewShareLink?.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}) ?? Promise.reject(new Error("previewShareLink not registered")),
		);

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-985 preview needs no account", () => {
	it("answers without any authentication", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result["title"]).toBe(MARKER_TITLE);
		expect(result["ownerName"]).toBeNull();
		expect(result["startsAt"]).toBeNull();
		expect(result["endsAt"]).toBeNull();
	});
});

describe("HU-985 input validation", () => {
	it.each([
		null,
		undefined,
		"plain-string",
		{},
		{ eventId: "" },
		{ eventId: "   " },
		{ eventId: 42 },
		{ eventId: "a/b" },
	] as const)(
		"rejects malformed eventId %j with invalid-argument",
		async (data) => {
			const { previewShareLink } = await loadCallables();
			const fakeDb = hoisted.state.current;
			expect(previewShareLink).toBeDefined();
			if (!previewShareLink || !fakeDb) return;

			const error = await captureError(
				previewShareLink.handler({
					auth: undefined,
					data,
				}),
			);
			expect(error?.[0]).toBe("invalid-argument");
			expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
		},
	);

	it.each([
		{ eventId: MARKER_EVENT_ID, token: "" },
		{ eventId: MARKER_EVENT_ID, token: 42 },
		{
			eventId: MARKER_EVENT_ID,
			token: "x".repeat(MAX_TOKEN_LENGTH + 1),
		},
		{ eventId: MARKER_EVENT_ID, token: null },
	] as const)(
		"rejects malformed token %j with invalid-argument",
		async (data) => {
			const { previewShareLink } = await loadCallables();
			const fakeDb = hoisted.state.current;
			expect(previewShareLink).toBeDefined();
			if (!previewShareLink || !fakeDb) return;

			const error = await captureError(
				previewShareLink.handler({
					auth: undefined,
					data,
				}),
			);
			expect(error?.[0]).toBe("invalid-argument");
			expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
		},
	);
});

describe("HU-985 preview returns only title, dates and owner name", () => {
	it("returns title, startsAt, endsAt and ownerName and nothing else", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const startsAt = new Date(NOW.getTime() + DAY_MS).toISOString();
		const endsAt = new Date(NOW.getTime() + 2 * DAY_MS).toISOString();
		const { token } = seedLink(fakeDb, {
			title: MARKER_TITLE,
			startsAt,
			endsAt,
			ownerName: MARKER_OWNER_NAME,
		});

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result["title"]).toBe(MARKER_TITLE);
		expect(result["startsAt"]).toBe(startsAt);
		expect(result["endsAt"]).toBe(endsAt);
		expect(result["ownerName"]).toBe(MARKER_OWNER_NAME);
	});

	it("returns null for absent title, dates and owner name", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb);

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result["title"]).toBeNull();
		expect(result["startsAt"]).toBeNull();
		expect(result["endsAt"]).toBeNull();
		expect(result["ownerName"]).toBeNull();
	});

	it("never returns the owner's uid, email, description or location", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, {
			title: MARKER_TITLE,
			ownerUid: "MARKER_OTHER_UID_HU985",
			email: "MARKER_EMAIL_HU985@example.com",
			description: "MARKER_DESCRIPTION_HU985",
			location: "MARKER_LOCATION_HU985",
		});

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result)).not.toContain("ownerUid");
		expect(Object.keys(result)).not.toContain("email");
		expect(Object.keys(result)).not.toContain("description");
		expect(Object.keys(result)).not.toContain("location");
		expect(Object.keys(result)).not.toContain("userId");
		expect(Object.keys(result)).not.toContain("tokenHash");
		expect(Object.keys(result)).not.toContain("token");
		expect(result["title"]).toBe(MARKER_TITLE);
	});
});

describe("HU-985 invalid, revoked and expired links answer identically", () => {
	it("unknown eventId answers not-found", async () => {
		const { previewShareLink } = await loadCallables();
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink) return;

		const error = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: "does-not-exist", token: newToken() },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("wrong token (hash mismatch) answers the same not-found", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		seedLink(fakeDb, { title: MARKER_TITLE });
		const wrongToken = newToken();

		const error = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: wrongToken },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("revoked link (deleted) answers the same not-found", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });
		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);

		const error = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
		expect(fakeDb.docs.has(`eventShareLinks/${MARKER_EVENT_ID}`)).toBe(false);
	});

	it("expired link (expiresAt <= now) answers the same not-found", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, {
			title: MARKER_TITLE,
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() - 1)),
		});

		const error = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("all four dead-link situations are indistinguishable", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const unknownEvent = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: "does-not-exist", token },
			}),
		);
		const wrongHash = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}),
		);
		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);
		const revoked = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, {
			eventId: MARKER_EVENT_ID,
			ownerUid: MARKER_OWNER_UID,
			tokenHash: sha256Hex(token),
			createdAt: Timestamp.fromDate(NOW),
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() - 1)),
		});
		const expired = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);

		expect(unknownEvent?.[0]).toBe("not-found");
		expect(unknownEvent?.[1]).toBe("Link not available");
		expect(wrongHash).toEqual(unknownEvent);
		expect(revoked).toEqual(unknownEvent);
		expect(expired).toEqual(unknownEvent);
	});
});

describe("HU-985 preview rate limit", () => {
	it("allows 3 previews per minute per link, then resource-exhausted", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			const result = (await previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			})) as Doc;
			expect(result["title"]).toBe(MARKER_TITLE);
		}

		const exhausted = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(exhausted?.[0]).toBe("resource-exhausted");
		expect(exhausted?.[1]).toBe("Too many previews");

		const rateDocs = fakeDb.entriesIn("rateLimits/");
		expect(rateDocs.length).toBeGreaterThan(0);
		for (const [, doc] of rateDocs) {
			expect(doc["expiresAt"]).toBeInstanceOf(Timestamp);
		}
	});

	it("rate limit is keyed by token hash: another token gets its own window", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const first = seedLink(fakeDb, { title: MARKER_TITLE });
		const second = seedLink(fakeDb, {
			eventId: MARKER_FOREIGN_EVENT_ID,
			title: MARKER_TITLE,
		});

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			await previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: first.token },
			});
		}
		const firstExhausted = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: first.token },
			}),
		);
		expect(firstExhausted?.[0]).toBe("resource-exhausted");

		const secondResult = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_FOREIGN_EVENT_ID, token: second.token },
		})) as Doc;
		expect(secondResult["title"]).toBe(MARKER_TITLE);
	});

	it("advancing one minute resets the preview window", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		for (let i = 0; i < PREVIEWS_PER_MINUTE; i += 1) {
			await previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			});
		}
		const exhausted = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(exhausted?.[0]).toBe("resource-exhausted");

		vi.setSystemTime(new Date(NOW.getTime() + MINUTE_MS));
		const reset = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;
		expect(reset["title"]).toBe(MARKER_TITLE);
	});

	it("never stores or returns the raw token, only its hash", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const { token, tokenHash } = seedLink(fakeDb, { title: MARKER_TITLE });

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		const stored = fakeDb.docs.get(`eventShareLinks/${MARKER_EVENT_ID}`);
		expect(stored?.["tokenHash"]).toBe(tokenHash);
		expect(JSON.stringify(stored)).not.toContain(token);
		expect(JSON.stringify(result)).not.toContain(token);
		expect(result).not.toHaveProperty("tokenHash");
		expect(result).not.toHaveProperty("token");
	});
});
