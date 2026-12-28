import { createHash } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-985: minimal preview of an event for anyone holding a share
 * link, with no account required.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `previewShareLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. Input
 *   `{ eventId, token }`. No authentication is required: anyone with the link
 *   may preview.
 *   Returns only `{ title, startsAt, endsAt, ownerName }` (dates as ISO
 *   strings). Never returns emails, uids, description or location.
 *   An invalid, revoked or expired link answers identically (`not-found`).
 *   Usage is rate-limited per link (`resource-exhausted` over the cap).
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
const now = () => NOW;
const PREVIEW_USES_CAP = 3;

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU985";
const MARKER_OTHER_OWNER_UID = "MARKER_OTHER_OWNER_HU985";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU985";
const MARKER_FOREIGN_EVENT_ID = "MARKER_FOREIGN_EVENT_HU985";
const MARKER_TOKEN = "MARKER_TOKEN_HU985";
const MARKER_WRONG_TOKEN = "MARKER_WRONG_TOKEN_HU985";
const MARKER_TITLE = "MARKER_TITLE_HU985";
const MARKER_OWNER_NAME = "MARKER_OWNER_NAME_HU985";

const tokenHash = createHash("sha256").update(MARKER_TOKEN).digest("hex");

const baseLink = () => ({
	eventId: MARKER_EVENT_ID,
	ownerUid: MARKER_OWNER_UID,
	tokenHash,
	createdAt: Timestamp.fromDate(now()),
	expiresAt: Timestamp.fromDate(new Date(now().getTime() + TTL_MS)),
	title: MARKER_TITLE,
	startsAt: "2026-12-27T09:00:00.000Z",
	endsAt: "2026-12-27T10:00:00.000Z",
	ownerName: MARKER_OWNER_NAME,
});

const data = (eventId: string, token: string) => ({ eventId, token });

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };

function createFakeDb(initial: Record<string, Doc> = {}) {
	const docs = new Map<string, Doc>();
	const versions = new Map<string, number>();
	let autoId = 0;

	for (const [path, doc] of Object.entries(initial)) {
		docs.set(path, doc);
		versions.set(path, 1);
	}

	const getVersion = (path: string) => versions.get(path) ?? 0;

	const writeDoc = (path: string, doc: Doc) => {
		docs.set(path, doc);
		versions.set(path, getVersion(path) + 1);
	};

	const deleteDoc = (path: string) => {
		docs.delete(path);
		versions.set(path, getVersion(path) + 1);
	};

	const makeSnapshot = (path: string) => {
		const doc = docs.get(path);
		return {
			id: path.split("/").pop() ?? "",
			exists: doc !== undefined,
			data: () => doc,
			get: (field: string) => (doc ? doc[field] : undefined),
		};
	};

	const makeRef = (path: string) => ({
		id: path.split("/").pop() ?? "",
		path,
		get: async () => {
			await Promise.resolve();
			return makeSnapshot(path);
		},
		set: async (doc: Doc, options?: { merge?: boolean }) => {
			await Promise.resolve();
			if (options?.merge) {
				writeDoc(path, { ...(docs.get(path) ?? {}), ...doc });
			} else {
				writeDoc(path, doc);
			}
		},
		update: async (doc: Doc) => {
			await Promise.resolve();
			const existing = docs.get(path);
			if (!existing) throw new Error(`No document at ${path}`);
			writeDoc(path, { ...existing, ...doc });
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
				doc: Doc,
				options?: { merge?: boolean },
			): unknown;
			update(ref: ReturnType<typeof makeRef>, doc: Doc): unknown;
			delete(ref: ReturnType<typeof makeRef>): unknown;
		}) => Promise<T>,
	): Promise<T> => {
		for (let attempt = 0; attempt < 200; attempt += 1) {
			const reads = new Map<string, number>();
			const pending: Array<() => void> = [];
			const tx = {
				get: async (
					ref: ReturnType<typeof makeRef>,
				): Promise<ReturnType<typeof makeSnapshot>> => {
					await Promise.resolve();
					if (!reads.has(ref.path)) {
						reads.set(ref.path, getVersion(ref.path));
					}
					return makeSnapshot(ref.path);
				},
				set: (
					ref: ReturnType<typeof makeRef>,
					doc: Doc,
					options?: { merge?: boolean },
				) => {
					pending.push(() => {
						if (options?.merge) {
							writeDoc(ref.path, { ...(docs.get(ref.path) ?? {}), ...doc });
						} else {
							writeDoc(ref.path, doc);
						}
					});
					return tx;
				},
				update: (ref: ReturnType<typeof makeRef>, doc: Doc) => {
					pending.push(() => {
						const existing = docs.get(ref.path);
						if (!existing) throw new Error(`No document at ${ref.path}`);
						writeDoc(ref.path, { ...existing, ...doc });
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
		},
		[`events/${MARKER_FOREIGN_EVENT_ID}`]: {
			userId: MARKER_OTHER_OWNER_UID,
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
	hoisted.state.current = createFakeDb(seedEvents());
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("HU-985 preview callable configuration", () => {
	it("registers previewShareLink with App Check in EU on database planu and no auth required", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());

		await previewShareLink.handler({
			auth: undefined,
			data: data(MARKER_EVENT_ID, MARKER_TOKEN),
		});

		expect(previewShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(previewShareLink?.options["enforceAppCheck"]).toBe(true);

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-985 no account required", () => {
	it("previews without signing in, and ignores any provided auth", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());

		await previewShareLink.handler({
			auth: undefined,
			data: data(MARKER_EVENT_ID, MARKER_TOKEN),
		});
		await previewShareLink.handler({
			auth: ownerAuth,
			data: data(MARKER_EVENT_ID, MARKER_TOKEN),
		});

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: data(MARKER_EVENT_ID, MARKER_TOKEN),
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result["title"]).toBe(MARKER_TITLE);
		expect(result["startsAt"]).toBe("2026-12-27T09:00:00.000Z");
		expect(result["endsAt"]).toBe("2026-12-27T10:00:00.000Z");
		expect(result["ownerName"]).toBe(MARKER_OWNER_NAME);
		expect(result).not.toHaveProperty("ownerUid");
		expect(result).not.toHaveProperty("email");
		expect(result).not.toHaveProperty("description");
		expect(result).not.toHaveProperty("location");
		expect(result).not.toHaveProperty("tokenHash");
		expect(result).not.toHaveProperty("eventId");
	});
});

describe("HU-985 invalid input", () => {
	it("rejects missing or malformed eventId and token with invalid-argument", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const badInputs: unknown[] = [
			null,
			undefined,
			{},
			{ eventId: "" },
			{ eventId: "   " },
			{ token: "" },
			{ eventId: MARKER_EVENT_ID },
			{ token: MARKER_TOKEN },
			{ eventId: 42, token: MARKER_TOKEN },
			{ eventId: MARKER_EVENT_ID, token: 42 },
			{ eventId: "a/b", token: MARKER_TOKEN },
		];

		for (const payload of badInputs) {
			expect(
				(
					await captureError(
						previewShareLink.handler({ auth: undefined, data: payload }),
					)
				)?.[0],
			).toBe("invalid-argument");
		}

		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-985 invalid, revoked and expired links answer identically", () => {
	it("returns the same not-found error for unknown eventId, wrong token, revoked link and expired link", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		const unknownEvent = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data("does-not-exist", MARKER_TOKEN),
			}),
		);

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());
		const wrongToken = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_WRONG_TOKEN),
			}),
		);

		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);
		const revoked = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_TOKEN),
			}),
		);

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, {
			...baseLink(),
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() - 1)),
		});
		const expired = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_TOKEN),
			}),
		);

		expect(unknownEvent?.[0]).toBe("not-found");
		expect(wrongToken).toEqual(unknownEvent);
		expect(revoked).toEqual(unknownEvent);
		expect(expired).toEqual(unknownEvent);

		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-985 valid preview returns only title, dates and owner name", () => {
	it("returns exactly title, startsAt, endsAt and ownerName for a live link", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());

		const result = (await previewShareLink.handler({
			auth: undefined,
			data: data(MARKER_EVENT_ID, MARKER_TOKEN),
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual([
			"endsAt",
			"ownerName",
			"startsAt",
			"title",
		]);
		expect(result["title"]).toBe(MARKER_TITLE);
		expect(result["startsAt"]).toBe("2026-12-27T09:00:00.000Z");
		expect(result["endsAt"]).toBe("2026-12-27T10:00:00.000Z");
		expect(result["ownerName"]).toBe(MARKER_OWNER_NAME);
		expect(result).not.toHaveProperty("ownerUid");
		expect(result).not.toHaveProperty("email");
		expect(result).not.toHaveProperty("description");
		expect(result).not.toHaveProperty("location");
		expect(result).not.toHaveProperty("tokenHash");
		expect(result).not.toHaveProperty("eventId");
	});
});

describe("HU-985 rate limit per link", () => {
	it("allows PREVIEW_USES_CAP previews per link then throws resource-exhausted", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());

		for (let i = 0; i < PREVIEW_USES_CAP; i += 1) {
			const result = (await previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_TOKEN),
			})) as Doc;
			expect(result["title"]).toBe(MARKER_TITLE);
		}

		const overLimit = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_TOKEN),
			}),
		);
		expect(overLimit?.[0]).toBe("resource-exhausted");

		// An invalid link still answers not-found, never resource-exhausted.
		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);
		const invalidAfterCap = await captureError(
			previewShareLink.handler({
				auth: undefined,
				data: data(MARKER_EVENT_ID, MARKER_TOKEN),
			}),
		);
		expect(invalidAfterCap?.[0]).toBe("not-found");
	});

	it("enforces the per-link cap atomically under concurrent calls", async () => {
		const { previewShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(previewShareLink).toBeDefined();
		if (!previewShareLink || !fakeDb) return;

		fakeDb.docs.set(`eventShareLinks/${MARKER_EVENT_ID}`, baseLink());

		const totalCalls = PREVIEW_USES_CAP + 3;
		const outcomes = await Promise.allSettled(
			Array.from({ length: totalCalls }, () =>
				previewShareLink.handler({
					auth: undefined,
					data: data(MARKER_EVENT_ID, MARKER_TOKEN),
				}),
			),
		);

		const succeeded = outcomes.filter((o) => o.status === "fulfilled");
		const rejected = outcomes.filter((o) => o.status === "rejected");
		const rejectedCodes = rejected.map((o) =>
			o.reason instanceof HttpsError ? o.reason.code : "other",
		);

		expect(succeeded).toHaveLength(PREVIEW_USES_CAP);
		expect(rejected).toHaveLength(3);
		expect(rejectedCodes.every((c) => c === "resource-exhausted")).toBe(true);
	});
});
