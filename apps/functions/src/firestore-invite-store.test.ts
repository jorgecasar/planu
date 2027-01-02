import { createHash } from "node:crypto";
import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

type DocData = Record<string, unknown>;
type InviteRole = "viewer" | "editor";
type InviteOutcome = "invited" | "not-owner" | "has-access";

interface InviteInput {
	eventId: string;
	invitedBy: string;
	invitedByName: string;
	inviteeUid: string;
	inviteeEmailHash?: string;
	role: InviteRole;
	now: Date;
}

interface InviteStore {
	reserve: (key: string, cap: number, expiresAt: Date) => Promise<boolean>;
	findOwner: (username: string) => Promise<string | null>;
	invite: (input: InviteInput) => Promise<InviteOutcome>;
}

type StoreFactory = (firestore: Firestore) => InviteStore;
type CallHandler = (req: { auth?: DocData; data: unknown }) => Promise<unknown>;
type CallEntry = { options: DocData; handler: CallHandler };
type Filter = { field: string; op: string; value: unknown };
type PendingWrite =
	| { kind: "write"; path: string; data: DocData; merge: boolean }
	| { kind: "delete"; path: string };

// Typed as `string` so typecheck passes before the adapter module exists.
const STORE_MODULE_PATH: string = "./firestore-invite-store.js";

const OWNER_UID = "MARKER_OWNER_UID";
const OTHER_UID = "MARKER_OTHER_UID";
const GUEST_UID = "MARKER_GUEST_UID";
const OWNER_NAME = "MARKER_OWNER_NAME";
const OWNER_EMAIL = "marker.owner@example.com";
const GUEST_EMAIL = "Marker.Guest@Example.COM";
const EVENT_ID = "MARKER_EVENT_ID";
const USERNAME = "marker_guest";
const NOW = new Date("2026-12-26T10:00:00.000Z");
const EARLIER = new Date("2026-12-20T08:00:00.000Z");
const EVENT_START = new Date("2027-01-10T18:00:00.000Z");
const EVENT_END = new Date("2027-01-10T21:00:00.000Z");

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

const toDate = (v: unknown): Date | null =>
	v instanceof Timestamp ? v.toDate() : v instanceof Date ? v : null;

const normalize = (data: DocData): DocData =>
	Object.fromEntries(
		Object.entries(data).map(([k, v]) => [
			k,
			v instanceof Date ? Timestamp.fromDate(v) : v,
		]),
	);

interface FakeDocRef {
	kind: "doc";
	id: string;
	path: string;
	get: () => Promise<FakeSnap>;
	set: (data: DocData, opts?: { merge?: boolean }) => Promise<void>;
	update: (data: DocData) => Promise<void>;
}

interface FakeSnap {
	id: string;
	ref: FakeDocRef;
	exists: boolean;
	data: () => DocData | undefined;
	get: (field: string) => unknown;
}

interface FakeQuery {
	kind: "query";
	where: (field: string, op: string, value: unknown) => FakeQuery;
	limit: (n: number) => FakeQuery;
	get: () => Promise<{ empty: boolean; size: number; docs: FakeSnap[] }>;
}

/** In-memory Firestore fake supporting transactions, queries, and Timestamps. */
function createFakeFirestore(initial: Record<string, DocData> = {}) {
	const docs = new Map<string, DocData>(
		Object.entries(initial).map(([p, d]) => [p, normalize(d)]),
	);
	const directOps: string[] = [];
	const txWrites: string[][] = [];

	const applyWrite = (path: string, data: DocData, merge: boolean) => {
		const norm = normalize(data);
		docs.set(path, merge ? { ...docs.get(path), ...norm } : norm);
	};

	const makeRef = (path: string): FakeDocRef => ({
		kind: "doc",
		id: path.slice(path.lastIndexOf("/") + 1),
		path,
		get: async () => {
			directOps.push(`get:${path}`);
			return makeSnap(path);
		},
		set: async (data, opts) => {
			directOps.push(`set:${path}`);
			applyWrite(path, data, opts?.merge === true);
		},
		update: async (data) => {
			directOps.push(`update:${path}`);
			applyWrite(path, data, true);
		},
	});

	const makeSnap = (path: string): FakeSnap => {
		const stored = docs.get(path);
		const ref = makeRef(path);
		return {
			id: ref.id,
			ref,
			exists: stored !== undefined,
			data: () => (stored ? { ...stored } : undefined),
			get: (field: string) => stored?.[field],
		};
	};

	const match = (d: DocData, f: Filter) =>
		f.op === "=="
			? d[f.field] === f.value
			: f.op === "!=" && d[f.field] !== f.value;

	const makeQuery = (
		col: string,
		filters: Filter[],
		max?: number,
	): FakeQuery => {
		const run = () => {
			const prefix = `${col}/`;
			const list: FakeSnap[] = [];
			for (const [path, data] of docs.entries()) {
				if (!path.startsWith(prefix) || path.includes("/", prefix.length))
					continue;
				if (filters.every((f) => match(data, f))) list.push(makeSnap(path));
			}
			const sliced = max === undefined ? list : list.slice(0, max);
			return { empty: sliced.length === 0, size: sliced.length, docs: sliced };
		};
		return {
			kind: "query",
			where: (field, op, value) =>
				makeQuery(col, [...filters, { field, op, value }], max),
			limit: (n) => makeQuery(col, filters, n),
			get: async () => {
				directOps.push(`query:${col}`);
				return run();
			},
		};
	};

	const runTransaction = vi.fn(
		async <T>(
			callback: (tx: {
				get: (t: FakeDocRef | FakeQuery) => Promise<unknown>;
				set: (r: FakeDocRef, d: DocData, o?: { merge?: boolean }) => void;
				update: (r: FakeDocRef, d: DocData) => void;
				delete: (r: FakeDocRef) => void;
			}) => Promise<T>,
		): Promise<T> => {
			const pending: PendingWrite[] = [];
			const tx = {
				get: async (target: FakeDocRef | FakeQuery) => {
					if (target.kind === "doc") return makeSnap(target.path);
					const prev = directOps.length;
					const result = await target.get();
					directOps.length = prev;
					return result;
				},
				set: (r: FakeDocRef, data: DocData, o?: { merge?: boolean }) =>
					void pending.push({
						kind: "write",
						path: r.path,
						data,
						merge: o?.merge === true,
					}),
				update: (r: FakeDocRef, data: DocData) =>
					void pending.push({ kind: "write", path: r.path, data, merge: true }),
				delete: (r: FakeDocRef) =>
					void pending.push({ kind: "delete", path: r.path }),
			};
			const result = await callback(tx);
			for (const w of pending) {
				if (w.kind === "delete") docs.delete(w.path);
				else applyWrite(w.path, w.data, w.merge);
			}
			txWrites.push(pending.map((w) => w.path));
			return result;
		},
	);

	const firestore = {
		doc: makeRef,
		collection: (name: string) => ({
			doc: (id: string) => makeRef(`${name}/${id}`),
			where: (field: string, op: string, value: unknown) =>
				makeQuery(name, [{ field, op, value }]),
			limit: (n: number) => makeQuery(name, [], n),
		}),
		runTransaction,
	} as unknown as Firestore;

	return { firestore, docs, directOps, txWrites, runTransaction };
}

const mocks = vi.hoisted(() => {
	const callables = new Map<unknown, CallEntry>();
	const dbs: Array<string | undefined> = [];
	const box: { current: ReturnType<typeof createFakeFirestore> | undefined } = {
		current: undefined,
	};
	const onCall = vi.fn((options: DocData, handler: CallHandler) => {
		const entry = { options, handler };
		callables.set(entry, entry);
		return entry;
	});
	const proxy = {
		doc: (path: string) => box.current?.firestore.doc(path),
		collection: (name: string) => box.current?.firestore.collection(name),
		runTransaction: (fn: never) => box.current?.firestore.runTransaction(fn),
	} as unknown as Firestore;
	return { callables, dbs, box, onCall, proxy };
});

vi.mock("firebase-functions/v2/https", async (orig) => ({
	...(await orig<object>()),
	onCall: mocks.onCall,
}));

vi.mock("firebase-admin/firestore", async (orig) => ({
	...(await orig<object>()),
	getFirestore: vi.fn((_app?: unknown, databaseId?: string) => {
		mocks.dbs.push(databaseId);
		return mocks.proxy;
	}),
}));

const authMocks = vi.hoisted(() => {
	const getUser = vi.fn(
		async (
			uid: string,
		): Promise<{
			uid: string;
			disabled: boolean;
			displayName?: string;
			email?: string;
		}> => ({
			uid,
			disabled: false,
			displayName: OWNER_NAME,
			email: OWNER_EMAIL,
		}),
	);
	return { getUser };
});

vi.mock("firebase-admin/auth", async (orig) => ({
	...(await orig<object>()),
	getAuth: vi.fn(() => ({ getUser: authMocks.getUser })),
}));

beforeEach(() => {
	authMocks.getUser.mockReset();
	authMocks.getUser.mockImplementation(async (uid: string) =>
		uid === OWNER_UID
			? {
					uid: OWNER_UID,
					disabled: false,
					displayName: OWNER_NAME,
					email: OWNER_EMAIL,
				}
			: { uid, disabled: false },
	);
});

afterEach(() => {
	mocks.dbs.length = 0;
	mocks.box.current = undefined;
});

const loadStoreFactory = async (): Promise<StoreFactory> =>
	((await import(/* @vite-ignore */ STORE_MODULE_PATH)) as DocData)[
		"createFirestoreInviteStore"
	] as StoreFactory;

const baseEvent = (overrides: DocData = {}): DocData => ({
	userId: OWNER_UID,
	title: "MARKER_EVENT_TITLE",
	location: "  MARKER_LOCATION  ",
	startDate: EVENT_START,
	endDate: EVENT_END,
	allDay: false,
	memberIds: [OWNER_UID],
	roles: {},
	...overrides,
});

const invitePath = (eventId = EVENT_ID, uid = GUEST_UID) =>
	`eventInvites/${eventId}_${uid}`;

describe("HU-1281 createFirestoreInviteStore", () => {
	it("exports createFirestoreInviteStore", async () => {
		const mod = await import(/* @vite-ignore */ STORE_MODULE_PATH).catch(
			() => undefined,
		);
		expect(mod).toBeDefined();
		expect(typeof mod?.createFirestoreInviteStore).toBe("function");
	});

	it("counts attempts in transactions over rateLimits with expiresAt and enforces the cap", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore();
		const store = (await loadStoreFactory())(fake.firestore);
		const key = `invite_username_${OWNER_UID}_2026-12-26`;
		const expiresAt = new Date("2026-12-27T00:00:00.000Z");

		const results = [
			await store.reserve(key, 2, expiresAt),
			await store.reserve(key, 2, expiresAt),
			await store.reserve(key, 2, expiresAt),
		];

		expect(results).toEqual([true, true, false]);
		expect(fake.runTransaction).toHaveBeenCalledTimes(3);
		expect(fake.txWrites[2]).toEqual([]);
		const limitDoc = fake.docs.get(`rateLimits/${key}`);
		expect(limitDoc?.["count"]).toBe(2);
		expect(toDate(limitDoc?.["expiresAt"])).toEqual(expiresAt);
	});

	it("findOwner returns the uid for an active username and null for unknown or released names", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			[`usernames/${USERNAME}`]: {
				ownerUid: GUEST_UID,
				releasedAt: null,
				releasedBy: null,
			},
			"usernames/marker_released": {
				ownerUid: null,
				releasedAt: EARLIER,
				releasedBy: GUEST_UID,
			},
			"usernames/marker_released_with_uid": {
				ownerUid: GUEST_UID,
				releasedAt: EARLIER,
				releasedBy: GUEST_UID,
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		expect(await store.findOwner(USERNAME)).toBe(GUEST_UID);
		expect(await store.findOwner("marker_unknown")).toBeNull();
		expect(await store.findOwner("marker_released")).toBeNull();
		expect(await store.findOwner("marker_released_with_uid")).toBeNull();
	});

	it("invite returns not-owner without writing when the event is missing or owned by someone else", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			"events/MARKER_FOREIGN": baseEvent({ userId: OTHER_UID }),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const missing = await store.invite({
			eventId: "MARKER_MISSING",
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "viewer",
			now: NOW,
		});
		const foreign = await store.invite({
			eventId: "MARKER_FOREIGN",
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "viewer",
			now: NOW,
		});

		expect([missing, foreign]).toEqual(["not-owner", "not-owner"]);
		expect(fake.runTransaction).toHaveBeenCalledTimes(2);
		expect(fake.txWrites).toEqual([[], []]);
		expect(fake.docs.get(invitePath("MARKER_MISSING"))).toBeUndefined();
		expect(fake.docs.get(invitePath("MARKER_FOREIGN"))).toBeUndefined();
	});

	it("invite returns has-access without writing when the invitee is already in memberIds", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const emailHash = sha256Hex(GUEST_EMAIL.toLowerCase());
		const offerPath = `eventInvitesByEmail/MARKER_MEMBER_EVENT_${emailHash}`;
		const fake = createFakeFirestore({
			"events/MARKER_MEMBER_EVENT": baseEvent({
				memberIds: [OWNER_UID, GUEST_UID],
				roles: { [GUEST_UID]: "viewer" },
			}),
			[offerPath]: {
				eventId: "MARKER_MEMBER_EVENT",
				emailHash,
				invitedBy: OWNER_UID,
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const member = await store.invite({
			eventId: "MARKER_MEMBER_EVENT",
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			inviteeEmailHash: emailHash,
			role: "editor",
			now: NOW,
		});

		expect(member).toBe("has-access");
		expect(fake.txWrites).toEqual([[]]);
		expect(fake.docs.get(offerPath)).toBeDefined();
	});

	it("re-invites over an accepted invitation when the invitee is not in memberIds", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: baseEvent({ memberIds: [OWNER_UID] }),
			[invitePath()]: {
				eventId: EVENT_ID,
				inviteeUid: GUEST_UID,
				inviteeEmail: "old@example.com",
				invitedBy: OWNER_UID,
				role: "viewer",
				status: "accepted",
				createdAt: EARLIER,
				decidedAt: EARLIER,
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "editor",
			now: NOW,
		});

		expect(outcome).toBe("invited");
		const written = fake.docs.get(invitePath());
		expect(written?.["status"]).toBe("pending");
		expect(written?.["role"]).toBe("editor");
		expect(written?.["decidedAt"]).toBeNull();
		expect(toDate(written?.["createdAt"])).toEqual(NOW);
		expect(written).not.toHaveProperty("inviteeEmail");
	});

	it("deletes the pending email offer in the same transaction that writes the invitation", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const emailHash = sha256Hex(GUEST_EMAIL.toLowerCase());
		const offerPath = `eventInvitesByEmail/${EVENT_ID}_${emailHash}`;
		const decoyPath = `eventInvitesByEmail/${EVENT_ID}_${sha256Hex("other@example.com")}`;
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: baseEvent(),
			[offerPath]: {
				eventId: EVENT_ID,
				emailHash,
				invitedBy: OWNER_UID,
				role: "viewer",
			},
			[decoyPath]: {
				eventId: EVENT_ID,
				emailHash: sha256Hex("other@example.com"),
				invitedBy: OWNER_UID,
				role: "viewer",
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			inviteeEmailHash: emailHash,
			role: "editor",
			now: NOW,
		});

		expect(outcome).toBe("invited");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites[0]).toContain(invitePath());
		expect(fake.txWrites[0]).toContain(offerPath);
		expect(fake.docs.get(invitePath())).toBeDefined();
		expect(fake.docs.get(invitePath())).not.toHaveProperty("inviteeEmail");
		expect(fake.docs.get(offerPath)).toBeUndefined();
		expect(fake.docs.get(decoyPath)).toBeDefined();
	});

	it("invite writes a complete valid eventInvites doc atomically with no inviteeEmail and capped lengths", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const longTitle = "T".repeat(250);
		const longLocation = `  ${"L".repeat(250)}  `;
		const longInviter = "N".repeat(250);
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: baseEvent({
				title: longTitle,
				location: longLocation,
			}),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: longInviter,
			inviteeUid: GUEST_UID,
			role: "editor",
			now: NOW,
		});

		expect(outcome).toBe("invited");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites).toEqual([[invitePath()]]);
		const written = fake.docs.get(invitePath());
		expect(written).toBeDefined();
		expect(written).not.toHaveProperty("inviteeEmail");
		expect(written?.["eventId"]).toBe(EVENT_ID);
		expect(written?.["eventTitle"]).toBe("T".repeat(200));
		expect(written?.["inviteeUid"]).toBe(GUEST_UID);
		expect(written?.["invitedBy"]).toBe(OWNER_UID);
		expect(written?.["invitedByName"]).toBe("N".repeat(200));
		expect(written?.["role"]).toBe("editor");
		expect(written?.["status"]).toBe("pending");
		expect(toDate(written?.["createdAt"])).toEqual(NOW);
		expect(written?.["decidedAt"]).toBeNull();
		expect(toDate(written?.["eventStartDate"])).toEqual(EVENT_START);
		expect(toDate(written?.["eventEndDate"])).toEqual(EVENT_END);
		expect(written?.["eventAllDay"]).toBe(false);
		expect(written?.["eventLocation"]).toBe("L".repeat(200));
		expect(
			[...fake.docs.keys()].some((k) => k.startsWith("eventInvitesByEmail/")),
		).toBe(false);
	});

	it("omits eventLocation when empty and defaults eventAllDay to true and missing dates to null", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: {
				userId: OWNER_UID,
				title: "MARKER_SPARSE",
				location: "   ",
				memberIds: [OWNER_UID],
				roles: {},
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "viewer",
			now: NOW,
		});

		expect(outcome).toBe("invited");
		const written = fake.docs.get(invitePath());
		expect(written).not.toHaveProperty("eventLocation");
		expect(written).not.toHaveProperty("inviteeEmail");
		expect(written?.["eventStartDate"]).toBeNull();
		expect(written?.["eventEndDate"]).toBeNull();
		expect(written?.["eventAllDay"]).toBe(true);
	});

	it("keeps createdAt when overwriting a pending invitation and strips any prior inviteeEmail", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: baseEvent(),
			[invitePath()]: {
				eventId: EVENT_ID,
				eventTitle: "OLD_TITLE",
				inviteeUid: GUEST_UID,
				inviteeEmail: "old@example.com",
				invitedBy: OWNER_UID,
				invitedByName: "OLD_NAME",
				role: "viewer",
				status: "pending",
				createdAt: EARLIER,
				decidedAt: null,
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "editor",
			now: NOW,
		});

		expect(outcome).toBe("invited");
		const written = fake.docs.get(invitePath());
		expect(written?.["role"]).toBe("editor");
		expect(written?.["eventTitle"]).toBe("MARKER_EVENT_TITLE");
		expect(written?.["status"]).toBe("pending");
		expect(written?.["decidedAt"]).toBeNull();
		expect(toDate(written?.["createdAt"])).toEqual(EARLIER);
		expect(written).not.toHaveProperty("inviteeEmail");
	});

	it("resets createdAt and decidedAt when re-inviting over a declined or removed invitation", async () => {
		await expect(
			import(/* @vite-ignore */ STORE_MODULE_PATH),
		).resolves.toHaveProperty("createFirestoreInviteStore");
		const fake = createFakeFirestore({
			[`events/${EVENT_ID}`]: baseEvent(),
			[invitePath()]: {
				eventId: EVENT_ID,
				eventTitle: "OLD_TITLE",
				inviteeUid: GUEST_UID,
				inviteeEmail: "old@example.com",
				invitedBy: OWNER_UID,
				role: "viewer",
				status: "declined",
				createdAt: EARLIER,
				decidedAt: EARLIER,
			},
			"events/MARKER_REMOVED_EVENT": baseEvent(),
			[invitePath("MARKER_REMOVED_EVENT")]: {
				eventId: "MARKER_REMOVED_EVENT",
				inviteeUid: GUEST_UID,
				invitedBy: OWNER_UID,
				status: "removed",
				decidedAt: EARLIER,
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const overDeclined = await store.invite({
			eventId: EVENT_ID,
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "editor",
			now: NOW,
		});
		const overRemoved = await store.invite({
			eventId: "MARKER_REMOVED_EVENT",
			invitedBy: OWNER_UID,
			invitedByName: OWNER_NAME,
			inviteeUid: GUEST_UID,
			role: "viewer",
			now: NOW,
		});

		expect([overDeclined, overRemoved]).toEqual(["invited", "invited"]);
		for (const path of [invitePath(), invitePath("MARKER_REMOVED_EVENT")]) {
			const written = fake.docs.get(path);
			expect(written?.["status"]).toBe("pending");
			expect(written?.["decidedAt"]).toBeNull();
			expect(toDate(written?.["createdAt"])).toEqual(NOW);
			expect(written).not.toHaveProperty("inviteeEmail");
		}
	});
});

describe("HU-1281 inviteByUsername callable", () => {
	it("exports inviteByUsername with App Check enforced in the functions region on database planu", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["inviteByUsername"];
		expect(exported).toBeDefined();
		const entry = mocks.callables.get(exported);
		expect(entry?.options).toMatchObject({
			region: FUNCTIONS_REGION,
			enforceAppCheck: true,
		});
		if (!entry) return;

		const fake = createFakeFirestore({
			[`usernames/${USERNAME}`]: {
				ownerUid: GUEST_UID,
				releasedAt: null,
				releasedBy: null,
			},
			[`events/${EVENT_ID}`]: baseEvent(),
		});
		mocks.box.current = fake;

		const result = await entry.handler({
			auth: {
				uid: OWNER_UID,
				token: {
					email_verified: true,
					name: OWNER_NAME,
					email: OWNER_EMAIL,
				},
			},
			data: { eventId: EVENT_ID, username: "MARKER_Guest", role: "viewer" },
		});

		expect(result).toEqual({ ok: true });
		expect(Object.keys(result as object)).toEqual(["ok"]);
		expect(mocks.dbs).toContain("planu");
		expect(mocks.dbs.every((db) => db === "planu")).toBe(true);
		const written = fake.docs.get(invitePath());
		expect(written).toBeDefined();
		expect(written).not.toHaveProperty("inviteeEmail");
		expect(written?.["inviteeUid"]).toBe(GUEST_UID);
		expect(written?.["status"]).toBe("pending");
		const limitPaths = [...fake.docs.keys()].filter((p) =>
			p.startsWith(`rateLimits/invite_username_${OWNER_UID}_`),
		);
		expect(limitPaths).toHaveLength(1);
		expect(fake.docs.get(limitPaths[0] ?? "")?.["count"]).toBe(1);
	}, 15_000);

	it("returns the same permission-denied message for a missing event and a foreign event", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["inviteByUsername"];
		const entry = mocks.callables.get(exported);
		expect(entry).toBeDefined();
		if (!entry) return;

		const fake = createFakeFirestore({
			[`usernames/${USERNAME}`]: {
				ownerUid: GUEST_UID,
				releasedAt: null,
				releasedBy: null,
			},
			"events/MARKER_FOREIGN": baseEvent({ userId: OTHER_UID }),
		});
		mocks.box.current = fake;

		const callFor = async (eventId: string) => {
			try {
				await entry.handler({
					auth: {
						uid: OWNER_UID,
						token: { email_verified: true, name: OWNER_NAME },
					},
					data: { eventId, username: USERNAME, role: "viewer" },
				});
				return undefined;
			} catch (error) {
				return error as { code?: string; message?: string };
			}
		};

		const missingErr = await callFor("MARKER_MISSING");
		const foreignErr = await callFor("MARKER_FOREIGN");

		expect(missingErr?.code).toBe("permission-denied");
		expect(foreignErr?.code).toBe("permission-denied");
		expect(missingErr?.message).toBe(foreignErr?.message);
	});

	it("deletes the invitee's pending email offer in the same transaction through the callable without storing or returning any email", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["inviteByUsername"];
		const entry = mocks.callables.get(exported);
		expect(entry).toBeDefined();
		if (!entry) return;

		const emailHash = sha256Hex(GUEST_EMAIL.toLowerCase());
		const offerPath = `eventInvitesByEmail/${EVENT_ID}_${emailHash}`;
		const fake = createFakeFirestore({
			[`usernames/${USERNAME}`]: {
				ownerUid: GUEST_UID,
				releasedAt: null,
				releasedBy: null,
			},
			[`events/${EVENT_ID}`]: baseEvent(),
			[offerPath]: {
				eventId: EVENT_ID,
				emailHash,
				invitedBy: OWNER_UID,
				role: "viewer",
			},
		});
		mocks.box.current = fake;
		authMocks.getUser.mockImplementation(async (uid: string) =>
			uid === GUEST_UID
				? { uid: GUEST_UID, disabled: false, email: GUEST_EMAIL }
				: {
						uid: OWNER_UID,
						disabled: false,
						displayName: OWNER_NAME,
						email: OWNER_EMAIL,
					},
		);

		const result = await entry.handler({
			auth: {
				uid: OWNER_UID,
				token: { email_verified: true, name: OWNER_NAME, email: OWNER_EMAIL },
			},
			data: { eventId: EVENT_ID, username: USERNAME, role: "editor" },
		});

		expect(result).toEqual({ ok: true });
		expect(Object.keys(result as object)).toEqual(["ok"]);
		expect(fake.docs.get(invitePath())).toBeDefined();
		expect(fake.docs.get(invitePath())).not.toHaveProperty("inviteeEmail");
		expect(fake.docs.get(offerPath)).toBeUndefined();
		expect(
			fake.txWrites.some(
				(paths) => paths.includes(invitePath()) && paths.includes(offerPath),
			),
		).toBe(true);
	});

	it("returns the same not-found error and writes nothing when the invitee's Auth account is missing or disabled", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["inviteByUsername"];
		const entry = mocks.callables.get(exported);
		expect(entry).toBeDefined();
		if (!entry) return;

		const callFor = async (username: string) => {
			try {
				await entry.handler({
					auth: {
						uid: OWNER_UID,
						token: { email_verified: true, name: OWNER_NAME },
					},
					data: { eventId: EVENT_ID, username, role: "viewer" },
				});
				return undefined;
			} catch (error) {
				return error as { code?: string; message?: string };
			}
		};

		const emailHash = sha256Hex(GUEST_EMAIL.toLowerCase());
		const offerPath = `eventInvitesByEmail/${EVENT_ID}_${emailHash}`;
		const fake = createFakeFirestore({
			[`usernames/${USERNAME}`]: {
				ownerUid: GUEST_UID,
				releasedAt: null,
				releasedBy: null,
			},
			[`events/${EVENT_ID}`]: baseEvent(),
			[offerPath]: { eventId: EVENT_ID, emailHash, invitedBy: OWNER_UID },
		});
		mocks.box.current = fake;

		const unknownErr = await callFor("marker_unknown");

		const userNotFound = Object.assign(new Error("auth/user-not-found"), {
			code: "auth/user-not-found",
		});
		authMocks.getUser.mockImplementation(async (uid: string) => {
			if (uid === GUEST_UID) throw userNotFound;
			return {
				uid: OWNER_UID,
				disabled: false,
				displayName: OWNER_NAME,
				email: OWNER_EMAIL,
			};
		});
		const deletedErr = await callFor(USERNAME);

		authMocks.getUser.mockImplementation(async (uid: string) =>
			uid === GUEST_UID
				? { uid: GUEST_UID, disabled: true, email: GUEST_EMAIL }
				: {
						uid: OWNER_UID,
						disabled: false,
						displayName: OWNER_NAME,
						email: OWNER_EMAIL,
					},
		);
		const disabledErr = await callFor(USERNAME);

		expect(unknownErr?.code).toBe("not-found");
		expect(deletedErr?.code).toBe("not-found");
		expect(disabledErr?.code).toBe("not-found");
		expect(deletedErr?.message).toBe(unknownErr?.message);
		expect(disabledErr?.message).toBe(unknownErr?.message);
		expect(fake.docs.get(invitePath())).toBeUndefined();
		expect(fake.docs.get(offerPath)).toBeDefined();
	});
});
