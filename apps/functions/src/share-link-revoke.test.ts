import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-983: the verified owner revokes an event's share link.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `revokeShareLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. Input
 *   `{ eventId }`. Deletes `eventShareLinks/{eventId}`. Only the verified
 *   event owner may call it. Returns `{ revoked: boolean }`. Revoking never
 *   touches `events/{eventId}` or its memberships: people who already
 *   entered keep their access.
 */

type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const DAY_MS = 86_400_000;
const TTL_MS = 30 * DAY_MS;
const NOW = new Date("2026-12-26T10:00:00.000Z");

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU983";
const MARKER_OTHER_OWNER_UID = "MARKER_OTHER_OWNER_HU983";
const MARKER_EDITOR_UID = "MARKER_EDITOR_UID_HU983";
const MARKER_VIEWER_UID = "MARKER_VIEWER_UID_HU983";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU983";
const MARKER_FOREIGN_EVENT_ID = "MARKER_FOREIGN_EVENT_HU983";

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };
const otherOwnerAuth = {
	uid: MARKER_OTHER_OWNER_UID,
	token: { email_verified: true },
};
const editorAuth = { uid: MARKER_EDITOR_UID, token: { email_verified: true } };
const viewerAuth = { uid: MARKER_VIEWER_UID, token: { email_verified: true } };

function createFakeDb(initial: Record<string, Doc> = {}) {
	const docs = new Map<string, Doc>();
	const versions = new Map<string, number>();
	let autoId = 0;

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
	revokeShareLink: CallableEntry | undefined;
	getShareLinkStatus: CallableEntry | undefined;
}> {
	const mod = (await import("./index.js")) as Doc;
	return {
		revokeShareLink: hoisted.entries.get(mod["revokeShareLink"]),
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

describe("HU-983 revoke callable configuration", () => {
	it("registers revokeShareLink with App Check in EU on database planu", async () => {
		const { revokeShareLink } = await loadCallables();

		expect(revokeShareLink).toBeDefined();
		expect(revokeShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(revokeShareLink?.options["enforceAppCheck"]).toBe(true);

		if (revokeShareLink) {
			await revokeShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID },
			});
		}

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-983 guards and ownership", () => {
	it("requires authentication and strictly verified email before touching Firestore", async () => {
		const { revokeShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		if (!revokeShareLink || !fakeDb) return;

		const data = { eventId: MARKER_EVENT_ID };

		expect(
			(
				await captureError(revokeShareLink.handler({ auth: undefined, data }))
			)?.[0],
		).toBe("unauthenticated");

		for (const verified of [undefined, false, "true"]) {
			const auth = {
				uid: MARKER_OWNER_UID,
				token: { email_verified: verified },
			};
			expect(
				(await captureError(revokeShareLink.handler({ auth, data })))?.[0],
			).toBe("permission-denied");
		}

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("rejects invalid eventId payloads with invalid-argument", async () => {
		const { revokeShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		if (!revokeShareLink || !fakeDb) return;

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
					await captureError(revokeShareLink.handler({ auth: ownerAuth, data }))
				)?.[0],
			).toBe("invalid-argument");
		}

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("returns the same error for missing, foreign, editor and viewer callers", async () => {
		const { revokeShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		if (!revokeShareLink || !fakeDb) return;

		const missing = await captureError(
			revokeShareLink.handler({
				auth: ownerAuth,
				data: { eventId: "does-not-exist" },
			}),
		);
		const foreign = await captureError(
			revokeShareLink.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_FOREIGN_EVENT_ID },
			}),
		);
		const editor = await captureError(
			revokeShareLink.handler({
				auth: editorAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		const viewer = await captureError(
			revokeShareLink.handler({
				auth: viewerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);

		expect(missing?.[0]).toBe("permission-denied");
		expect(foreign).toEqual(missing);
		expect(editor).toEqual(missing);
		expect(viewer).toEqual(missing);

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-983 revoke disables the link and keeps members' access", () => {
	it("deletes the link, reports it inactive, and leaves memberships untouched", async () => {
		const { revokeShareLink, getShareLinkStatus } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		expect(getShareLinkStatus).toBeDefined();
		if (!revokeShareLink || !getShareLinkStatus || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, {
			eventId: MARKER_EVENT_ID,
			ownerUid: MARKER_OWNER_UID,
			tokenHash: "MARKER_TOKEN_HASH_HU983",
			createdAt: Timestamp.fromDate(NOW),
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() + TTL_MS)),
		});

		const result = (await revokeShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual(["revoked"]);
		expect(result["revoked"]).toBe(true);
		expect(fakeDb.docs.has(`eventShareLinks/${MARKER_EVENT_ID}`)).toBe(false);

		const status = (await getShareLinkStatus.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;
		expect(status["active"]).toBe(false);

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		expect(event?.["userId"]).toBe(MARKER_OWNER_UID);
		expect(event?.["memberIds"]).toEqual([
			MARKER_OWNER_UID,
			MARKER_EDITOR_UID,
			MARKER_VIEWER_UID,
		]);
		expect(event?.["roles"]).toEqual({
			[MARKER_EDITOR_UID]: "editor",
			[MARKER_VIEWER_UID]: "viewer",
		});
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});

	it("does not allow a foreign, editor or viewer caller to revoke", async () => {
		const { revokeShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		if (!revokeShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, {
			eventId: MARKER_EVENT_ID,
			ownerUid: MARKER_OWNER_UID,
			tokenHash: "MARKER_TOKEN_HASH_HU983",
			createdAt: Timestamp.fromDate(NOW),
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() + TTL_MS)),
		});

		const foreign = await captureError(
			revokeShareLink.handler({
				auth: otherOwnerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		const editor = await captureError(
			revokeShareLink.handler({
				auth: editorAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);
		const viewer = await captureError(
			revokeShareLink.handler({
				auth: viewerAuth,
				data: { eventId: MARKER_EVENT_ID },
			}),
		);

		expect(foreign?.[0]).toBe("permission-denied");
		expect(editor?.[0]).toBe("permission-denied");
		expect(viewer?.[0]).toBe("permission-denied");
		expect(fakeDb.docs.has(`eventShareLinks/${MARKER_EVENT_ID}`)).toBe(true);
	});
});

describe("HU-983 revoke when there is no link", () => {
	it("returns revoked false without writing anything", async () => {
		const { revokeShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(revokeShareLink).toBeDefined();
		if (!revokeShareLink || !fakeDb) return;

		const result = (await revokeShareLink.handler({
			auth: ownerAuth,
			data: { eventId: MARKER_EVENT_ID },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual(["revoked"]);
		expect(result["revoked"]).toBe(false);
		expect(fakeDb.docs.has(`eventShareLinks/${MARKER_EVENT_ID}`)).toBe(false);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});
