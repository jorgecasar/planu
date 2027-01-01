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

const GONE = "gone-user";
const STAYS = "other-user";
const AT = Timestamp.fromDate(new Date("2026-12-24T10:00:00Z"));

const calendarLink = (ownerUid: string): Data => ({
	ownerUid,
	tokenHash: `MARKER_HASH_HU1328_${ownerUid}`,
	createdAt: AT,
	expiresAt: AT,
});

describe("sweepOwnedData — calendar links", () => {
	it("deletes the calendar link owned by the deleted account and leaves others intact", async () => {
		const { firestore, docs } = fakeFirestore({
			[`calendarLinks/${GONE}`]: calendarLink(GONE),
			[`calendarLinks/${STAYS}`]: calendarLink(STAYS),
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		expect(docs.has(`calendarLinks/${GONE}`)).toBe(false);
		expect(docs.get(`calendarLinks/${STAYS}`)).toEqual(calendarLink(STAYS));
	});

	it("is idempotent for calendar links: a second run does nothing", async () => {
		const { firestore, docs } = fakeFirestore({
			[`calendarLinks/${GONE}`]: calendarLink(GONE),
		});
		const bucket = fakeBucket();

		await sweepOwnedData(GONE, { firestore, bucket });
		expect(docs.has(`calendarLinks/${GONE}`)).toBe(false);

		await expect(
			sweepOwnedData(GONE, { firestore, bucket }),
		).resolves.toBeUndefined();
		expect(docs.has(`calendarLinks/${GONE}`)).toBe(false);
	});
});
