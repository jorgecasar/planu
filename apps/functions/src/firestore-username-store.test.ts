import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";
import type { UsernameStore } from "./reserve-username.js";

type DocData = Record<string, unknown>;
type StoreFactory = (firestore: Firestore) => UsernameStore;
type CallHandler = (req: { auth?: DocData; data: unknown }) => Promise<unknown>;
type CallEntry = { options: DocData; handler: CallHandler };
type Filter = { field: string; op: string; value: unknown };
type PendingWrite = { path: string; data: DocData; merge: boolean };

// Typed as `string` so typecheck passes before the adapter module exists.
const STORE_MODULE_PATH: string = "./firestore-username-store.js";
const [UID_A, UID_B] = ["MARKER_UID_A", "MARKER_UID_B"];
const [NAME_A, NAME_B] = ["marker_alpha", "marker_beta"];
const DAY_MS = 86_400_000;
const QUARANTINE_MS = 90 * DAY_MS;
const NOW = new Date("2026-12-26T10:00:00.000Z");
const profilePath = (uid: string) => `userProfiles/${uid}`;

const ownedBy = (ownerUid: string): DocData => ({
	ownerUid,
	releasedAt: null,
	releasedBy: null,
});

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
					void pending.push({ path: r.path, data, merge: o?.merge === true }),
				update: (r: FakeDocRef, data: DocData) =>
					void pending.push({ path: r.path, data, merge: true }),
			};
			const result = await callback(tx);
			for (const w of pending) applyWrite(w.path, w.data, w.merge);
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
	const getUser = vi.fn(async (_uid: string) => ({
		uid: _uid,
		disabled: false,
	}));
	return { getUser };
});

vi.mock("firebase-admin/auth", async (orig) => ({
	...(await orig<object>()),
	getAuth: vi.fn(() => ({ getUser: authMocks.getUser })),
}));

beforeEach(() => {
	authMocks.getUser.mockReset();
	authMocks.getUser.mockResolvedValue({ uid: UID_A, disabled: false });
});

const loadStoreFactory = async (): Promise<StoreFactory> =>
	((await import(STORE_MODULE_PATH)) as DocData)[
		"createFirestoreUsernameStore"
	] as StoreFactory;

afterEach(() => {
	mocks.dbs.length = 0;
	mocks.box.current = undefined;
});

describe("HU-1140 createFirestoreUsernameStore", () => {
	it("counts attempts in transactions over rateLimits with expiresAt and enforces the cap", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore();
		const store = (await loadStoreFactory())(fake.firestore);
		const key = `MARKER_LIMIT_${UID_A}_2026-12-26`;
		const expiresAt = new Date("2026-12-27T00:00:00.000Z");

		const results = [
			await store.reserve(key, 2, expiresAt),
			await store.reserve(key, 2, expiresAt),
			await store.reserve(key, 2, expiresAt),
		];

		expect(results).toEqual([true, true, false]);
		expect(fake.runTransaction).toHaveBeenCalledTimes(3);
		expect(fake.directOps).toEqual([]);
		expect(fake.txWrites[2]).toEqual([]);
		const limitDoc = fake.docs.get(`rateLimits/${key}`);
		expect(limitDoc?.["count"]).toBe(2);
		expect(toDate(limitDoc?.["expiresAt"])).toEqual(expiresAt);
	});

	it("claims a free username in a transaction with ownerUid and null released fields", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore();
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.claim(UID_A, NAME_A, NOW);

		expect(outcome).toBe("claimed");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.directOps).toEqual([]);
		expect(fake.docs.get(`usernames/${NAME_A}`)).toMatchObject(ownedBy(UID_A));
	});

	it("returns unchanged for the current owner and taken for another account; unchanged still publishes the username", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[`usernames/${NAME_A}`]: ownedBy(UID_A),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const sameOwner = await store.claim(UID_A, NAME_A, NOW);
		const otherOwner = await store.claim(UID_B, NAME_A, NOW);

		expect([sameOwner, otherOwner]).toEqual(["unchanged", "taken"]);
		expect(fake.txWrites).toEqual([[profilePath(UID_A)], []]);
		expect(fake.docs.get(`usernames/${NAME_A}`)).toMatchObject(ownedBy(UID_A));
	});

	it("releases the previous username in the same transaction and holds it for 90 days", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[`usernames/${NAME_A}`]: ownedBy(UID_A),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const switched = await store.claim(UID_A, NAME_B, NOW);

		expect(switched).toBe("claimed");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites[0]).toContain(`usernames/${NAME_B}`);
		expect(fake.txWrites[0]).toContain(`usernames/${NAME_A}`);
		expect(fake.docs.get(`usernames/${NAME_B}`)).toMatchObject(ownedBy(UID_A));
		const released = fake.docs.get(`usernames/${NAME_A}`);
		expect(toDate(released?.["releasedAt"])).toEqual(NOW);
		expect(released?.["releasedBy"]).toBe(UID_A);

		const beforeExpiry = new Date(NOW.getTime() + QUARANTINE_MS - 1);
		expect(await store.claim(UID_B, NAME_A, beforeExpiry)).toBe("taken");

		const atExpiry = new Date(NOW.getTime() + QUARANTINE_MS);
		expect(await store.claim(UID_B, NAME_A, atExpiry)).toBe("claimed");
		expect(fake.docs.get(`usernames/${NAME_A}`)).toMatchObject(ownedBy(UID_B));
	});

	it("lets the former owner reclaim their released username during the 90-day hold", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[`usernames/${NAME_A}`]: {
				ownerUid: null,
				releasedAt: NOW,
				releasedBy: UID_A,
			},
			[`usernames/${NAME_B}`]: ownedBy(UID_A),
		});
		const store = (await loadStoreFactory())(fake.firestore);
		const fiveDaysLater = new Date(NOW.getTime() + 5 * DAY_MS);

		const outcome = await store.claim(UID_A, NAME_A, fiveDaysLater);

		expect(outcome).toBe("claimed");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.docs.get(`usernames/${NAME_A}`)).toMatchObject(ownedBy(UID_A));
		const releasedB = fake.docs.get(`usernames/${NAME_B}`);
		expect(toDate(releasedB?.["releasedAt"])).toEqual(fiveDaysLater);
		expect(releasedB?.["releasedBy"]).toBe(UID_A);
	});
});

describe("HU-1140 reserveUsername callable", () => {
	it("exports reserveUsername with App Check enforced in the functions region on database planu", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["reserveUsername"];
		expect(exported).toBeDefined();
		const entry = mocks.callables.get(exported);
		expect(entry?.options).toMatchObject({
			region: FUNCTIONS_REGION,
			enforceAppCheck: true,
		});
		if (!entry) return;

		const fake = createFakeFirestore();
		mocks.box.current = fake;
		const result = await entry.handler({
			auth: { uid: UID_A, token: { email_verified: true } },
			data: { username: "MARKER_Alpha" },
		});

		expect(result).toEqual({ username: NAME_A });
		expect(mocks.dbs).toContain("planu");
		expect(mocks.dbs.every((db) => db === "planu")).toBe(true);
		expect(fake.docs.get(`usernames/${NAME_A}`)).toMatchObject(ownedBy(UID_A));
		const limitPaths = [...fake.docs.keys()].filter((p) =>
			p.startsWith("rateLimits/"),
		);
		expect(limitPaths).toHaveLength(1);
		const limitDoc = fake.docs.get(limitPaths[0] ?? "");
		expect(limitDoc?.["count"]).toBe(1);
		expect(toDate(limitDoc?.["expiresAt"])).toBeInstanceOf(Date);
	}, 15_000);

	it("rejects a deleted account without writing", async () => {
		const indexMod = (await import("./index.js")) as DocData;
		const exported = indexMod["reserveUsername"];
		const entry = mocks.callables.get(exported);
		expect(entry).toBeDefined();
		if (!entry) return;

		const userNotFound = Object.assign(new Error("auth/user-not-found"), {
			code: "auth/user-not-found",
		});
		authMocks.getUser.mockRejectedValueOnce(userNotFound);

		const fake = createFakeFirestore();
		mocks.box.current = fake;

		let error: unknown;
		try {
			await entry.handler({
				auth: { uid: UID_A, token: { email_verified: true } },
				data: { username: "MARKER_deleted_account" },
			});
		} catch (e) {
			error = e;
		}
		expect(error).toBeDefined();
		expect((error as { code?: string } | undefined)?.code).toBe(
			"unauthenticated",
		);
		expect(fake.runTransaction).not.toHaveBeenCalled();
		expect(fake.directOps).toEqual([]);
		expect(fake.txWrites).toEqual([]);
		expect(fake.docs.get(`usernames/MARKER_deleted_account`)).toBeUndefined();
	});
});

describe("HU-1247 publish the claimed username to the profile", () => {
	it('claim "claimed" writes username into userProfiles/{uid} with merge, keeping displayName and photoURL', async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[profilePath(UID_A)]: {
				displayName: "MARKER_DISPLAY_A",
				photoURL: "MARKER_PHOTO_A",
			},
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.claim(UID_A, NAME_A, NOW);

		expect(outcome).toBe("claimed");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites[0]).toContain(profilePath(UID_A));
		const profile = fake.docs.get(profilePath(UID_A));
		expect(profile).toMatchObject({
			username: NAME_A,
			displayName: "MARKER_DISPLAY_A",
			photoURL: "MARKER_PHOTO_A",
		});
	});

	it('claim "claimed" when userProfiles/{uid} is absent creates it with username only', async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore();
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.claim(UID_A, NAME_A, NOW);

		expect(outcome).toBe("claimed");
		expect(fake.txWrites[0]).toContain(profilePath(UID_A));
		expect(fake.docs.get(profilePath(UID_A))).toEqual({ username: NAME_A });
	});

	it("changing to another name replaces username in the profile", async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[profilePath(UID_A)]: { username: NAME_A },
			[`usernames/${NAME_A}`]: ownedBy(UID_A),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const switched = await store.claim(UID_A, NAME_B, NOW);

		expect(switched).toBe("claimed");
		expect(fake.txWrites[0]).toContain(profilePath(UID_A));
		expect(fake.docs.get(profilePath(UID_A))).toEqual({ username: NAME_B });
	});

	it('outcome "unchanged" also writes username (repairs a missing field)', async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[`usernames/${NAME_A}`]: ownedBy(UID_A),
			[profilePath(UID_A)]: { displayName: "MARKER_DISPLAY_A" },
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.claim(UID_A, NAME_A, NOW);

		expect(outcome).toBe("unchanged");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites[0]).toContain(profilePath(UID_A));
		expect(fake.docs.get(profilePath(UID_A))).toMatchObject({
			username: NAME_A,
			displayName: "MARKER_DISPLAY_A",
		});
	});

	it('outcome "taken" writes nothing to userProfiles', async () => {
		await expect(import(STORE_MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreUsernameStore",
		);
		const fake = createFakeFirestore({
			[`usernames/${NAME_A}`]: ownedBy(UID_B),
		});
		const store = (await loadStoreFactory())(fake.firestore);

		const outcome = await store.claim(UID_A, NAME_A, NOW);

		expect(outcome).toBe("taken");
		expect(fake.runTransaction).toHaveBeenCalledTimes(1);
		expect(fake.txWrites).toEqual([[]]);
		expect(fake.docs.get(profilePath(UID_A))).toBeUndefined();
	});
});
