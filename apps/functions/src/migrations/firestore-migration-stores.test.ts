import {
	FieldValue,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import {
	backupDocId,
	createFirestoreMigrationPorts,
	fromFirestore,
} from "./firestore-migration-stores.js";
import { DELETE_FIELD } from "./types.js";

type Data = Record<string, unknown>;

/**
 * The slice of the admin Firestore API the adapters use, over a `Map` of
 * documents by path. Batches apply on `commit`, and every commit is recorded
 * with its operations.
 */
function fakeFirestore(initial: Record<string, Data> = {}) {
	const docs = new Map<string, Data>(Object.entries(initial));
	const commits: string[][] = [];
	let failNextCommit = false;
	const ref = (path: string) => ({
		path,
		id: path.split("/").at(-1) as string,
		async set(data: Data) {
			docs.set(path, { ...data });
		},
		async get() {
			const data = docs.get(path);
			return {
				exists: data !== undefined,
				id: path.split("/").at(-1),
				data: () => (data ? { ...data } : undefined),
			};
		},
	});
	const query = (collection: string, after: string | null, max: number) => ({
		orderBy: () => query(collection, after, max),
		limit: (n: number) => query(collection, after, n),
		startAfter: (id: string) => query(collection, id, max),
		async get() {
			const depth = collection.split("/").length + 1;
			const matching = [...docs.keys()]
				.filter(
					(path) =>
						path.startsWith(`${collection}/`) &&
						path.split("/").length === depth,
				)
				.sort()
				.map((path) => path.split("/").at(-1) as string)
				.filter((id) => after === null || id > after)
				.slice(0, max);
			const snapshots = matching.map((id) => {
				const path = `${collection}/${id}`;
				return { id, ref: ref(path), data: () => ({ ...docs.get(path) }) };
			});
			return {
				docs: snapshots,
				size: snapshots.length,
				empty: !snapshots.length,
			};
		},
	});
	const firestore = {
		collection: (name: string) => ({
			...query(name, null, Number.POSITIVE_INFINITY),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		doc: (path: string) => ref(path),
		batch() {
			const ops: Array<() => void> = [];
			const names: string[] = [];
			return {
				set(target: { path: string }, data: Data) {
					names.push(`set ${target.path}`);
					ops.push(() => docs.set(target.path, { ...data }));
				},
				update(target: { path: string }, data: Data) {
					names.push(`update ${target.path}`);
					ops.push(() => {
						const next = { ...docs.get(target.path) };
						for (const [field, value] of Object.entries(data)) {
							if (value instanceof FieldValue) {
								delete next[field];
							} else {
								next[field] = value;
							}
						}
						docs.set(target.path, next);
					});
				},
				async commit() {
					if (failNextCommit) {
						failNextCommit = false;
						throw new Error("commit failed");
					}
					for (const op of ops) op();
					commits.push(names);
				},
			};
		},
	};
	return {
		firestore: firestore as unknown as Firestore,
		docs,
		commits,
		failNextCommit() {
			failNextCommit = true;
		},
	};
}

const AT = new Date("2026-12-20T10:00:00Z");

describe("fromFirestore", () => {
	it("turns timestamps into dates, also inside maps and lists", () => {
		expect(
			fromFirestore({
				at: Timestamp.fromDate(AT),
				nested: { at: Timestamp.fromDate(AT), n: 1 },
				list: [Timestamp.fromDate(AT), "x"],
				none: null,
			}),
		).toEqual({
			at: AT,
			nested: { at: AT, n: 1 },
			list: [AT, "x"],
			none: null,
		});
	});
});

describe("backupDocId", () => {
	it("encodes the slash of the path so it is a single document id", () => {
		expect(backupDocId("events/abc")).toBe("events%2Fabc");
	});
});

describe("Firestore migration ports", () => {
	it("scans a collection in pages, with dates", async () => {
		const initial: Record<string, Data> = {};
		for (let i = 0; i < 5; i += 1) {
			initial[`events/e${i}`] = { startDate: Timestamp.fromDate(AT) };
		}
		initial["events/e0/sub/x"] = { nested: true };
		initial["other/o1"] = {};
		const { firestore } = fakeFirestore(initial);
		const { reader } = createFirestoreMigrationPorts(firestore, {
			pageSize: 2,
		});

		const seen = [];
		for await (const doc of reader.scan("events")) seen.push(doc);

		expect(seen.map((doc) => doc.path)).toEqual([
			"events/e0",
			"events/e1",
			"events/e2",
			"events/e3",
			"events/e4",
		]);
		expect(seen[0]?.data).toEqual({ startDate: AT });
	});

	it("gets one document, or null when it does not exist", async () => {
		const { firestore } = fakeFirestore({ "events/a": { n: 1 } });
		const { reader } = createFirestoreMigrationPorts(firestore);

		expect(await reader.get("events/a")).toEqual({ n: 1 });
		expect(await reader.get("events/missing")).toBeNull();
	});

	it("puts a backup and its change in the same batch, never more than maxOps per commit", async () => {
		const { firestore, docs, commits } = fakeFirestore({
			"events/a": { n: 1 },
			"events/b": { n: 2 },
			"events/c": { n: 3 },
		});
		const { backups, writer } = createFirestoreMigrationPorts(firestore, {
			maxOps: 3,
		});

		for (const id of ["a", "b", "c"]) {
			const path = `events/${id}`;
			await backups.save("0001-x", {
				path,
				before: docs.get(path) as Data,
				fields: ["flag"],
			});
			await writer.update(path, { flag: true, n: DELETE_FIELD });
		}
		expect(commits).toHaveLength(2);
		await writer.flush();

		expect(commits).toEqual([
			["set _migrationBackups/0001-x/docs/events%2Fa", "update events/a"],
			["set _migrationBackups/0001-x/docs/events%2Fb", "update events/b"],
			["set _migrationBackups/0001-x/docs/events%2Fc", "update events/c"],
		]);
		expect(docs.get("events/a")).toEqual({ flag: true });
		expect(docs.get("_migrationBackups/0001-x/docs/events%2Fa")).toMatchObject({
			path: "events/a",
			before: { n: 1 },
			fields: ["flag"],
		});
	});

	it("caps a batch at 400 operations by default", async () => {
		const initial: Record<string, Data> = {};
		for (let i = 0; i < 401; i += 1) initial[`events/e${i}`] = {};
		const { firestore, commits } = fakeFirestore(initial);
		const { writer } = createFirestoreMigrationPorts(firestore);

		for (let i = 0; i < 401; i += 1) {
			await writer.update(`events/e${i}`, { flag: true });
		}
		await writer.flush();

		expect(commits.map((ops) => ops.length)).toEqual([400, 1]);
	});

	it("refuses a page size or batch size that would loop or split a backup from its change", () => {
		const { firestore } = fakeFirestore();
		expect(() =>
			createFirestoreMigrationPorts(firestore, { pageSize: 0 }),
		).toThrow(/pageSize/);
		expect(() =>
			createFirestoreMigrationPorts(firestore, { maxOps: 1 }),
		).toThrow(/maxOps/);
		expect(() =>
			createFirestoreMigrationPorts(firestore, { pageSize: 1.5 }),
		).toThrow(/pageSize/);
	});

	it("drops a batch whose commit failed so it is not committed again later", async () => {
		const { firestore, commits, failNextCommit } = fakeFirestore({
			"items/a": { n: 1 },
		});
		const ports = createFirestoreMigrationPorts(firestore);
		await ports.writer.update("items/a", { flag: true });
		failNextCommit();
		await expect(ports.writer.flush()).rejects.toThrow("commit failed");

		await ports.writer.flush();

		expect(commits).toEqual([]);
	});

	it("does not commit an empty batch", async () => {
		const { firestore, commits } = fakeFirestore();
		const { writer } = createFirestoreMigrationPorts(firestore);

		await writer.flush();

		expect(commits).toEqual([]);
	});

	it("lists the backups of one migration, with dates", async () => {
		const { firestore } = fakeFirestore({
			"_migrationBackups/0001-x/docs/events%2Fa": {
				path: "events/a",
				before: { startDate: Timestamp.fromDate(AT) },
				fields: ["endDate"],
				savedAt: Timestamp.fromDate(AT),
			},
			"_migrationBackups/0002-y/docs/events%2Fb": {
				path: "events/b",
				before: {},
				fields: ["x"],
			},
		});
		const { backups } = createFirestoreMigrationPorts(firestore);

		const listed = [];
		for await (const backup of backups.list("0001-x")) listed.push(backup);

		expect(listed).toEqual([
			{ path: "events/a", before: { startDate: AT }, fields: ["endDate"] },
		]);
	});

	it("saves and lists ledger entries in `_migrations`", async () => {
		const { firestore, docs } = fakeFirestore();
		const { store } = createFirestoreMigrationPorts(firestore);

		await store.save({
			id: "0001-x",
			status: "applied",
			appliedAt: AT,
			counts: { scanned: 2, changed: 1 },
			error: null,
		});

		expect(docs.get("_migrations/0001-x")).toEqual({
			id: "0001-x",
			status: "applied",
			appliedAt: AT,
			counts: { scanned: 2, changed: 1 },
			error: null,
		});
		docs.set("_migrations/0001-x", {
			...docs.get("_migrations/0001-x"),
			appliedAt: Timestamp.fromDate(AT),
		});
		expect(await store.list()).toEqual([
			{
				id: "0001-x",
				status: "applied",
				appliedAt: AT,
				counts: { scanned: 2, changed: 1 },
				error: null,
			},
		]);
	});

	it("refuses a ledger document with an unknown status", async () => {
		const { firestore } = fakeFirestore({
			"_migrations/0001-x": { id: "0001-x", status: "running" },
		});
		const { store } = createFirestoreMigrationPorts(firestore);

		await expect(store.list()).rejects.toThrow(/0001-x/);
	});
});
