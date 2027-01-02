import { createHash, randomBytes } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-1106: a verified person redeems a share link and becomes a
 * viewer of the event.
 *
 * Public interface fixed by these tests (exported from `./index.js`):
 * - `redeemShareLink`: `onCall` with `region: FUNCTIONS_REGION`,
 *   `enforceAppCheck: true`, Firestore database `"planu"`. Input
 *   `{ eventId, token }`. Requires a verified session. Reuses the live-link
 *   check (token, expiry, revocation) so unknown, wrong, revoked and expired
 *   links all answer `not-found` "Link not available". A live link lets the
 *   caller join as `viewer`: added to `events/{eventId}.memberIds` with
 *   `roles[uid] = "viewer"`. An existing member keeps their role. Someone
 *   with a `removed` tombstone in `eventInvites/{eventId}_{uid}` is not
 *   re-added.
 */
type Doc = Record<string, unknown>;
type CallableHandler = (request: {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}) => Promise<unknown>;
type CallableEntry = { options: Doc; handler: CallableHandler };

const DAY_MS = 86_400_000;
const TTL_MS = 30 * DAY_MS;
const MAX_TOKEN_LENGTH = 128;
const NOW = new Date("2026-12-26T10:00:00.000Z");

const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU1106";
const MARKER_READER_UID = "MARKER_READER_UID_HU1106";
const MARKER_EDITOR_UID = "MARKER_EDITOR_UID_HU1106";
const MARKER_VIEWER_UID = "MARKER_VIEWER_UID_HU1106";
const MARKER_REMOVED_UID = "MARKER_REMOVED_UID_HU1106";
const MARKER_OTHER_OWNER_UID = "MARKER_OTHER_OWNER_HU1106";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU1106";
const MARKER_FOREIGN_EVENT_ID = "MARKER_FOREIGN_EVENT_HU1106";
const MARKER_TITLE = "MARKER_TITLE_HU1106";

const ownerAuth = { uid: MARKER_OWNER_UID, token: { email_verified: true } };
const readerAuth = { uid: MARKER_READER_UID, token: { email_verified: true } };
const editorAuth = { uid: MARKER_EDITOR_UID, token: { email_verified: true } };
const viewerAuth = { uid: MARKER_VIEWER_UID, token: { email_verified: true } };
const removedAuth = {
	uid: MARKER_REMOVED_UID,
	token: { email_verified: true },
};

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

function seedRemovedTombstone(
	fakeDb: ReturnType<typeof createFakeDb>,
	eventId: string,
	uid: string,
): void {
	fakeDb.docs.set(`eventInvites/${eventId}_${uid}`, {
		status: "removed",
		eventId,
		inviteeUid: uid,
		role: "viewer",
	});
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

describe("HU-1106 redeem callable configuration", () => {
	it("registers redeemShareLink with App Check in EU on database planu", async () => {
		const { redeemShareLink } = await loadCallables();

		expect(redeemShareLink).toBeDefined();
		expect(redeemShareLink?.options["region"]).toBe(FUNCTIONS_REGION);
		expect(redeemShareLink?.options["enforceAppCheck"]).toBe(true);

		await captureError(
			redeemShareLink?.handler({
				auth: ownerAuth,
				data: { eventId: "does-not-exist", token: newToken() },
			}) ?? Promise.reject(new Error("redeemShareLink not registered")),
		);

		expect(hoisted.databases.length).toBeGreaterThan(0);
		expect(hoisted.databases.every((db) => db === "planu")).toBe(true);
	});
});

describe("HU-1106 redeem needs a verified account", () => {
	it("rejects an unauthenticated caller before touching Firestore", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const error = await captureError(
			redeemShareLink.handler({
				auth: undefined,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}),
		);
		expect(error?.[0]).toBe("unauthenticated");
		expect(fakeDb.entriesIn("eventShareLinks/")).toHaveLength(0);
		expect(fakeDb.entriesIn("rateLimits/")).toHaveLength(0);
		expect(fakeDb.entriesIn("eventInvites/")).toHaveLength(0);
	});

	it.each([undefined, false, "true"])(
		"rejects email_verified %j with permission-denied",
		async (verified) => {
			const { redeemShareLink } = await loadCallables();
			const fakeDb = hoisted.state.current;
			expect(redeemShareLink).toBeDefined();
			if (!redeemShareLink || !fakeDb) return;

			const auth = {
				uid: MARKER_READER_UID,
				token: { email_verified: verified },
			};
			const error = await captureError(
				redeemShareLink.handler({
					auth,
					data: { eventId: MARKER_EVENT_ID, token: newToken() },
				}),
			);
			expect(error?.[0]).toBe("permission-denied");
			expect(error?.[1]).toBe("Verified accounts only");
			expect(fakeDb.entriesIn("events/")).toHaveLength(2);
		},
	);
});

describe("HU-1106 input validation", () => {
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
			const { redeemShareLink } = await loadCallables();
			const fakeDb = hoisted.state.current;
			expect(redeemShareLink).toBeDefined();
			if (!redeemShareLink || !fakeDb) return;

			const error = await captureError(
				redeemShareLink.handler({
					auth: readerAuth,
					data,
				}),
			);
			expect(error?.[0]).toBe("invalid-argument");
			expect(fakeDb.docs.has(`events/${MARKER_EVENT_ID}`)).toBe(true);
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
			const { redeemShareLink } = await loadCallables();
			const fakeDb = hoisted.state.current;
			expect(redeemShareLink).toBeDefined();
			if (!redeemShareLink || !fakeDb) return;

			const error = await captureError(
				redeemShareLink.handler({
					auth: readerAuth,
					data,
				}),
			);
			expect(error?.[0]).toBe("invalid-argument");
			expect(fakeDb.docs.has(`events/${MARKER_EVENT_ID}`)).toBe(true);
		},
	);
});

describe("HU-1106 invalid, revoked and expired links answer identically", () => {
	it("unknown eventId answers not-found", async () => {
		const { redeemShareLink } = await loadCallables();
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink) return;

		const error = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: "does-not-exist", token: newToken() },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("wrong token (hash mismatch) answers the same not-found", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		seedLink(fakeDb, { title: MARKER_TITLE });
		const wrongToken = newToken();

		const error = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: MARKER_EVENT_ID, token: wrongToken },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("revoked link (deleted) answers the same not-found", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });
		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);

		const error = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
		expect(fakeDb.docs.has(`eventShareLinks/${MARKER_EVENT_ID}`)).toBe(false);
	});

	it("expired link (expiresAt <= now) answers the same not-found", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, {
			title: MARKER_TITLE,
			expiresAt: Timestamp.fromDate(new Date(NOW.getTime() - 1)),
		});

		const error = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("not-found");
		expect(error?.[1]).toBe("Link not available");
	});

	it("all four dead-link situations are indistinguishable", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const unknownEvent = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: "does-not-exist", token },
			}),
		);
		const wrongHash = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
				data: { eventId: MARKER_EVENT_ID, token: newToken() },
			}),
		);
		fakeDb.docs.delete(`eventShareLinks/${MARKER_EVENT_ID}`);
		const revoked = await captureError(
			redeemShareLink.handler({
				auth: readerAuth,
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
			redeemShareLink.handler({
				auth: readerAuth,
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

describe("HU-1106 redeem enters the event as viewer", () => {
	it("adds a verified, non-member caller to memberIds as viewer", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const result = (await redeemShareLink.handler({
			auth: readerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual(["role"]);
		expect(result["role"]).toBe("viewer");

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		expect(event?.["memberIds"]).toEqual([
			MARKER_OWNER_UID,
			MARKER_EDITOR_UID,
			MARKER_VIEWER_UID,
			MARKER_READER_UID,
		]);
		expect(event?.["roles"]).toEqual({
			[MARKER_EDITOR_UID]: "editor",
			[MARKER_VIEWER_UID]: "viewer",
			[MARKER_READER_UID]: "viewer",
		});
		expect(event?.["userId"]).toBe(MARKER_OWNER_UID);
	});

	it("is idempotent: redeeming twice keeps a single viewer entry", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const first = (await redeemShareLink.handler({
			auth: readerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;
		expect(first["role"]).toBe("viewer");

		const second = (await redeemShareLink.handler({
			auth: readerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;
		expect(second["role"]).toBe("viewer");

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		const memberIds = event?.["memberIds"] as string[] | undefined;
		expect(memberIds).toEqual([
			MARKER_OWNER_UID,
			MARKER_EDITOR_UID,
			MARKER_VIEWER_UID,
			MARKER_READER_UID,
		]);
		const readerOccurrences =
			memberIds?.filter((id) => id === MARKER_READER_UID) ?? [];
		expect(readerOccurrences).toHaveLength(1);
	});
});

describe("HU-1106 an existing member keeps their role", () => {
	it("an editor redeeming keeps editor and is not duplicated", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const result = (await redeemShareLink.handler({
			auth: editorAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(Object.keys(result).sort()).toEqual(["role"]);
		expect(result["role"]).toBe("editor");

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		expect(event?.["memberIds"]).toEqual([
			MARKER_OWNER_UID,
			MARKER_EDITOR_UID,
			MARKER_VIEWER_UID,
		]);
		expect(event?.["roles"]).toEqual({
			[MARKER_EDITOR_UID]: "editor",
			[MARKER_VIEWER_UID]: "viewer",
		});
	});

	it("a viewer redeeming keeps viewer", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const result = (await redeemShareLink.handler({
			auth: viewerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;

		expect(result["role"]).toBe("viewer");

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		const roles = event?.["roles"] as Record<string, string> | undefined;
		expect(event?.["memberIds"]).toContain(MARKER_VIEWER_UID);
		expect(roles?.[MARKER_VIEWER_UID]).toBe("viewer");
	});

	it("a foreign verified caller cannot join another's event", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		const { token } = seedLink(fakeDb, {
			eventId: MARKER_FOREIGN_EVENT_ID,
			title: MARKER_TITLE,
		});

		const result = (await redeemShareLink.handler({
			auth: readerAuth,
			data: { eventId: MARKER_FOREIGN_EVENT_ID, token },
		})) as Doc;

		expect(result["role"]).toBe("viewer");

		const foreign = fakeDb.docs.get(`events/${MARKER_FOREIGN_EVENT_ID}`);
		const foreignMemberIds = foreign?.["memberIds"] as string[] | undefined;
		const foreignRoles = foreign?.["roles"] as
			| Record<string, string>
			| undefined;
		expect(foreignMemberIds).toEqual([
			MARKER_OTHER_OWNER_UID,
			MARKER_READER_UID,
		]);
		expect(foreignRoles?.[MARKER_READER_UID]).toBe("viewer");
	});
});

describe("HU-1106 someone removed or left does not come back", () => {
	it("a removed caller is not re-added to the event", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		seedRemovedTombstone(fakeDb, MARKER_EVENT_ID, MARKER_REMOVED_UID);
		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		const error = await captureError(
			redeemShareLink.handler({
				auth: removedAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);
		expect(error?.[0]).toBe("permission-denied");
		expect(error?.[1]).toBe("Member not available");

		const event = fakeDb.docs.get(`events/${MARKER_EVENT_ID}`);
		const memberIds = event?.["memberIds"] as string[] | undefined;
		const roles = event?.["roles"] as Record<string, string> | undefined;
		expect(memberIds).not.toContain(MARKER_REMOVED_UID);
		expect(roles).not.toHaveProperty(MARKER_REMOVED_UID);
	});

	it("the link stays live after a removed caller is refused", async () => {
		const { redeemShareLink } = await loadCallables();
		const fakeDb = hoisted.state.current;
		expect(redeemShareLink).toBeDefined();
		if (!redeemShareLink || !fakeDb) return;

		seedRemovedTombstone(fakeDb, MARKER_EVENT_ID, MARKER_REMOVED_UID);
		const { token } = seedLink(fakeDb, { title: MARKER_TITLE });

		await captureError(
			redeemShareLink.handler({
				auth: removedAuth,
				data: { eventId: MARKER_EVENT_ID, token },
			}),
		);

		const eligible = (await redeemShareLink.handler({
			auth: readerAuth,
			data: { eventId: MARKER_EVENT_ID, token },
		})) as Doc;
		expect(eligible["role"]).toBe("viewer");
	});
});
