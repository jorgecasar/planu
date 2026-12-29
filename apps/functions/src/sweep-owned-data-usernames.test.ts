import {
	FieldValue,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { type SweepBucket, sweepOwnedData } from "./sweep-owned-data.js";

type Data = Record<string, unknown>;
type Filter = readonly [field: string, op: string, value: unknown];

function fakeFirestore(initial: Record<string, Data> = {}) {
	const docs = new Map<string, Data>(
		Object.entries(initial).map(([path, data]) => [path, { ...data }]),
	);

	const applyUpdate = (path: string, data: Data) => {
		const next = { ...docs.get(path) };
		for (const [field, value] of Object.entries(data)) {
			if (value instanceof FieldValue) {
				delete next[field];
			} else {
				next[field] = value;
			}
		}
		docs.set(path, next);
	};

	const ref = (path: string) => ({
		path,
		id: path.split("/").at(-1) as string,
		async delete() {
			docs.delete(path);
		},
		async set(data: Data) {
			docs.set(path, { ...data });
		},
		async update(data: Data) {
			applyUpdate(path, data);
		},
		async get() {
			const data = docs.get(path);
			return {
				exists: data !== undefined,
				id: path.split("/").at(-1) as string,
				ref: ref(path),
				data: () => (data ? { ...data } : undefined),
				get: (field: string) => data?.[field],
			};
		},
	});

	const query = (
		collection: string,
		filters: readonly Filter[],
		max: number,
	) => ({
		where: (field: string, op: string, value: unknown) =>
			query(collection, [...filters, [field, op, value]], max),
		select: () => query(collection, filters, max),
		limit: (n: number) => query(collection, filters, n),
		async get() {
			const depth = collection.split("/").length + 1;
			const snapshots = [...docs.entries()]
				.filter(
					([path]) =>
						path.startsWith(`${collection}/`) &&
						path.split("/").length === depth,
				)
				.filter(([, data]) =>
					filters.every(([field, op, value]) => {
						if (op === "==") return data[field] === value;
						throw new Error(`Unsupported query operator: ${op}`);
					}),
				)
				.sort(([a], [b]) => a.localeCompare(b))
				.slice(0, max)
				.map(([path, data]) => ({
					id: path.split("/").at(-1) as string,
					ref: ref(path),
					exists: true,
					data: () => ({ ...data }),
					get: (field: string) => data[field],
				}));
			return {
				docs: snapshots,
				size: snapshots.length,
				empty: snapshots.length === 0,
			};
		},
	});

	const firestore = {
		collection: (name: string) => ({
			...query(name, [], Number.POSITIVE_INFINITY),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		doc: (path: string) => ref(path),
		bulkWriter() {
			return {
				async delete(target: { path: string }) {
					docs.delete(target.path);
				},
				async set(target: { path: string }, data: Data) {
					docs.set(target.path, { ...data });
				},
				async update(target: { path: string }, data: Data) {
					applyUpdate(target.path, data);
				},
				async flush() {},
				async close() {},
			};
		},
		batch() {
			const ops: Array<() => void> = [];
			return {
				delete(target: { path: string }) {
					ops.push(() => docs.delete(target.path));
				},
				set(target: { path: string }, data: Data) {
					ops.push(() => docs.set(target.path, { ...data }));
				},
				update(target: { path: string }, data: Data) {
					ops.push(() => applyUpdate(target.path, data));
				},
				async commit() {
					for (const op of ops) op();
				},
			};
		},
	};

	return {
		firestore: firestore as unknown as Firestore,
		docs,
	};
}

function fakeBucket(): SweepBucket {
	return {
		deleteFiles: vi.fn(async () => {}),
	};
}

const GONE = "MARKER_UID_GONE_HU1130";
const STAYS = "MARKER_UID_STAYS_HU1130";
const RELEASED_BEFORE = Timestamp.fromDate(new Date("2026-01-01T00:00:00Z"));

describe("sweepOwnedData — usernames (HU-1130)", () => {
	it("releases the active reserved username: ownerUid and releasedBy cleared, releasedAt set for the 90-day hold", async () => {
		const { firestore, docs } = fakeFirestore({
			"usernames/marker_active_name": {
				ownerUid: GONE,
				releasedAt: null,
				releasedBy: null,
			},
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		const record = docs.get("usernames/marker_active_name");
		expect(record).toBeDefined();
		expect(record?.["ownerUid"]).toBeNull();
		expect(record?.["releasedBy"]).toBeNull();
		expect(record?.["releasedAt"]).not.toBeNull();
		expect(record?.["releasedAt"]).toBeInstanceOf(Timestamp);
	});

	it("clears the uid from a name released earlier and does not restart its releasedAt", async () => {
		const { firestore, docs } = fakeFirestore({
			"usernames/marker_old_name": {
				ownerUid: null,
				releasedAt: RELEASED_BEFORE,
				releasedBy: GONE,
			},
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		const record = docs.get("usernames/marker_old_name");
		expect(record).toBeDefined();
		expect(record?.["ownerUid"]).toBeNull();
		expect(record?.["releasedBy"]).toBeNull();
		expect(record?.["releasedAt"]).toEqual(RELEASED_BEFORE);
	});

	it("removes every trace of the deleted uid across active and previously released names, leaving other accounts' names intact", async () => {
		const { firestore, docs } = fakeFirestore({
			"usernames/marker_current": {
				ownerUid: GONE,
				releasedAt: null,
				releasedBy: null,
			},
			"usernames/marker_previous": {
				ownerUid: null,
				releasedAt: RELEASED_BEFORE,
				releasedBy: GONE,
			},
			"usernames/marker_other_active": {
				ownerUid: STAYS,
				releasedAt: null,
				releasedBy: null,
			},
			"usernames/marker_other_released": {
				ownerUid: null,
				releasedAt: RELEASED_BEFORE,
				releasedBy: STAYS,
			},
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		const current = docs.get("usernames/marker_current");
		const previous = docs.get("usernames/marker_previous");
		const otherActive = docs.get("usernames/marker_other_active");
		const otherReleased = docs.get("usernames/marker_other_released");

		expect(current?.["ownerUid"]).toBeNull();
		expect(current?.["releasedBy"]).toBeNull();
		expect(previous?.["ownerUid"]).toBeNull();
		expect(previous?.["releasedBy"]).toBeNull();
		expect(previous?.["releasedAt"]).toEqual(RELEASED_BEFORE);
		expect(otherActive).toEqual({
			ownerUid: STAYS,
			releasedAt: null,
			releasedBy: null,
		});
		expect(otherReleased).toEqual({
			ownerUid: null,
			releasedAt: RELEASED_BEFORE,
			releasedBy: STAYS,
		});
	});

	it("changes nothing when the deleted account has no username records", async () => {
		const { firestore, docs } = fakeFirestore({
			"usernames/marker_unrelated": {
				ownerUid: STAYS,
				releasedAt: null,
				releasedBy: null,
			},
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		expect(docs.get("usernames/marker_unrelated")).toEqual({
			ownerUid: STAYS,
			releasedAt: null,
			releasedBy: null,
		});
	});

	it("is idempotent: a repeated run leaves released usernames in the same state", async () => {
		const { firestore, docs } = fakeFirestore({
			"usernames/marker_active_name": {
				ownerUid: GONE,
				releasedAt: null,
				releasedBy: null,
			},
			"usernames/marker_old_name": {
				ownerUid: null,
				releasedAt: RELEASED_BEFORE,
				releasedBy: GONE,
			},
		});
		const bucket = fakeBucket();

		await sweepOwnedData(GONE, { firestore, bucket });
		const afterFirst = {
			active: { ...docs.get("usernames/marker_active_name") },
			old: { ...docs.get("usernames/marker_old_name") },
		};

		await sweepOwnedData(GONE, { firestore, bucket });

		const active = docs.get("usernames/marker_active_name");
		const old = docs.get("usernames/marker_old_name");
		expect(active?.["ownerUid"]).toBeNull();
		expect(active?.["releasedBy"]).toBeNull();
		expect(active?.["releasedAt"]).toEqual(afterFirst.active["releasedAt"]);
		expect(old?.["ownerUid"]).toBeNull();
		expect(old?.["releasedBy"]).toBeNull();
		expect(old?.["releasedAt"]).toEqual(RELEASED_BEFORE);
	});
});
