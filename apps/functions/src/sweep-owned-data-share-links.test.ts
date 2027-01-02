import {
	FieldValue,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { type SweepBucket, sweepOwnedData } from "./sweep-owned-data.js";

type Data = Record<string, unknown>;
type Filter = readonly [field: string, op: string, value: unknown];

/**
 * In-memory slice of the admin Firestore API used by `sweepOwnedData`, keyed
 * by full document path. Supports `bulkWriter`, direct document operations and
 * equality queries so tests assert on the remaining documents without coupling
 * to which write primitive the sweep chooses.
 */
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

const link = (eventId: string, ownerUid: string): Data => ({
	eventId,
	ownerUid,
	tokenHash: `MARKER_HASH_HU984_${eventId}`,
	createdAt: AT,
	expiresAt: AT,
});

describe("sweepOwnedData — share links", () => {
	it("deletes the share links owned by the deleted account and leaves other accounts' links intact", async () => {
		const { firestore, docs } = fakeFirestore({
			"events/event-a": { userId: GONE, title: "Event A" },
			"events/event-b": { userId: GONE, title: "Event B" },
			"events/event-other": { userId: STAYS, title: "Other" },
			"eventShareLinks/event-a": link("event-a", GONE),
			"eventShareLinks/event-b": link("event-b", GONE),
			"eventShareLinks/event-other": link("event-other", STAYS),
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		expect(docs.has("eventShareLinks/event-a")).toBe(false);
		expect(docs.has("eventShareLinks/event-b")).toBe(false);
		expect(docs.get("eventShareLinks/event-other")).toEqual(
			link("event-other", STAYS),
		);
	});

	it("deletes orphaned share links owned by the deleted account whose event no longer exists", async () => {
		const { firestore, docs } = fakeFirestore({
			"eventShareLinks/event-ghost": link("event-ghost", GONE),
			"eventShareLinks/event-other": link("event-other", STAYS),
		});

		await sweepOwnedData(GONE, { firestore, bucket: fakeBucket() });

		expect(docs.has("eventShareLinks/event-ghost")).toBe(false);
		expect(docs.get("eventShareLinks/event-other")).toEqual(
			link("event-other", STAYS),
		);
	});

	it("is idempotent for share links: a second run on a clean account does nothing", async () => {
		const { firestore, docs } = fakeFirestore({
			"eventShareLinks/event-a": link("event-a", GONE),
		});
		const bucket = fakeBucket();

		await sweepOwnedData(GONE, { firestore, bucket });

		expect(docs.has("eventShareLinks/event-a")).toBe(false);

		await expect(
			sweepOwnedData(GONE, { firestore, bucket }),
		).resolves.toBeUndefined();
		expect(docs.has("eventShareLinks/event-a")).toBe(false);
	});

	it("refuses a uid that is empty or has a slash in it", async () => {
		await expect(
			sweepOwnedData("", {
				firestore: fakeFirestore().firestore,
				bucket: fakeBucket(),
			}),
		).rejects.toThrow(/uid/);
		await expect(
			sweepOwnedData("a/b", {
				firestore: fakeFirestore().firestore,
				bucket: fakeBucket(),
			}),
		).rejects.toThrow(/uid/);
	});
});
