import { createHash, randomBytes } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-1107: limits on redeeming a share link.
 *
 * - When the event already has the maximum number of members, the redeem is
 *   rejected without writing anything: no rate-limit counter and no new member.
 * - Redeems per user and UTC day are capped: once `REDEEMS_PER_DAY` is spent,
 *   further redeems that day are rejected; another user and the next day keep
 *   their own limits.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `redeemShareLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. Input
 *   `{ eventId, token }`. Requires a verified session and a live link.
 */
type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-26T10:00:00.000Z");
const NEXT_DAY = new Date("2026-12-27T10:00:00.000Z");
const REDEEMS_PER_DAY = 5;

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU1107";
const MARKER_REDEEMER_UID = "MARKER_REDEEMER_UID_HU1107";
const MARKER_OTHER_UID = "MARKER_OTHER_UID_HU1107";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU1107";
const MARKER_FULL_EVENT_ID = "MARKER_FULL_EVENT_HU1107";
const MARKER_TITLE = "MARKER_TITLE_HU1107";

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };
const redeemerAuth = {
	uid: MARKER_REDEEMER_UID,
	token: { email_verified: true },
};
const otherAuth = { uid: MARKER_OTHER_UID, token: { email_verified: true } };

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

function seedEvents(): Record<string, Doc> {
	const fullMembers = [MARKER_OWNER_UID];
	for (let i = 0; i < 20; i += 1) {
		fullMembers.push(`MARKER_FULL_MEMBER_${i}_HU1107`);
	}
	return {
		[`events/${MARKER_EVENT_ID}`]: {
			userId: MARKER_OWNER_UID,
			memberIds: [MARKER_OWNER_UID],
			roles: {},
		},
		[`events/${MARKER_FULL_EVENT_ID}`]: {
			userId: MARKER_OWNER_UID,
			memberIds: fullMembers,
			roles: {},
		},
	};
}

function seedLink(
	fakeDb: ReturnType<typeof createFakeDb>,
	overrides: Doc = {},
): { token: string; tokenHash: string } {
	const token = newToken();
	const tokenHash = sha256Hex(token);
	const expiresAt = new Date(NOW.getTime() + 30 * DAY_MS);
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
	redeemShareLink: CallableEntry | undefined;
}> {
	const mod = (await import("./index.js")) as Doc;
	return {
		redeemShareLink: hoisted.entries.get(mod["redeemShareLink"]),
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

describe("HU-1107 a full event rejects the redeem without writing", () => {
	it("answers resource-exhausted and writes neither a counter nor a member", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, {
			eventId: MARKER_FULL_EVENT_ID,
			title: MARKER_TITLE,
		});

		const error = await captureError(
			redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_FULL_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("resource-exhausted");
		expect(error?.[1]).toBe("Event is full");

		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);

		const event = fakeDb.docs.get(`events/${MARKER_FULL_EVENT_ID}`);
		const memberIds = event?.["memberIds"] as string[] | undefined;
		expect(memberIds).toHaveLength(21);
		expect(memberIds).not.toContain(MARKER_REDEEMER_UID);
	});
});

describe("HU-1107 redeems per user and day are capped", () => {
	it("rejects beyond the daily cap and does not write the excess", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const token = seedLink(fakeDb, { title: MARKER_TITLE }).token;

		for (let i = 0; i < REDEEMS_PER_DAY; i += 1) {
			const result = (await redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			})) as Doc;
			expect(result["role"]).toBe("viewer");
		}

		expect(
			fakeDb.entriesIn("rateLimits/").map(([, doc]) => doc["count"]),
		).toEqual([REDEEMS_PER_DAY]);

		const exhausted = await captureError(
			redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(exhausted?.[0]).toBe("resource-exhausted");
		expect(exhausted?.[1]).toBe("Daily redeem limit reached");

		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(1);
		expect(
			fakeDb.entriesIn("rateLimits/").map(([, doc]) => doc["count"]),
		).toEqual([REDEEMS_PER_DAY]);

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		const memberIds = event?.["memberIds"] as string[] | undefined;
		expect(memberIds).toContain(MARKER_REDEEMER_UID);
		expect(
			(memberIds ?? []).filter((id) => id === MARKER_REDEEMER_UID),
		).toHaveLength(1);
	});

	it("gives another user their own daily limit on the same event", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const token = seedLink(fakeDb, { title: MARKER_TITLE }).token;

		for (let i = 0; i < REDEEMS_PER_DAY; i += 1) {
			await redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			});
		}
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(1);

		for (let i = 0; i < REDEEMS_PER_DAY; i += 1) {
			const result = (await redeemShareLink.handler({
				auth: otherAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			})) as Doc;
			expect(result["role"]).toBe("viewer");
		}

		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(2);
	});

	it("resets the daily cap on the next UTC day", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const token = seedLink(fakeDb, { title: MARKER_TITLE }).token;

		for (let i = 0; i < REDEEMS_PER_DAY; i += 1) {
			await redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			});
		}
		expect(
			fakeDb.entriesIn("rateLimits/").map(([, doc]) => doc["count"]),
		).toEqual([REDEEMS_PER_DAY]);

		vi.setSystemTime(NEXT_DAY);

		const result = (await redeemShareLink.handler({
			auth: redeemerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;
		expect(result["role"]).toBe("viewer");

		const newDayDocs = fakeDb.entriesIn("rateLimits/");
		expect(newDayDocs).toHaveLength(2);
		expect(newDayDocs.some(([, doc]) => doc["count"] === 1)).toBe(true);
	});

	it("does not consume a slot for a dead link", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		seedLink(fakeDb, { title: MARKER_TITLE });

		const error = await captureError(
			redeemShareLink.handler({
				auth: redeemerAuth,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");

		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
	});
});

describe("HU-1107 redeem callable configuration", () => {
	it("registers redeemShareLink with App Check in EU on database planu", async () => {
		const { redeemShareLink } = await loadCallables();

		expect(redeemShareLink).toBeDefined();
		expect(redeemShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(redeemShareLink?.options["enforceAppCheck"]).toBe(true);

		await captureError(
			redeemShareLink?.handler({
				auth: ownerAuth,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}) ?? Promise.reject(new Error("redeemShareLink not registered")),
		);

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});
