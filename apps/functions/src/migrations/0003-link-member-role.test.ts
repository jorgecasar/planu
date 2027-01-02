import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "./in-memory-stores.js";
import { migrations } from "./index.js";
import { runMigrations } from "./runner.js";
import type { Migration } from "./types.js";

const ID = "0003-link-member-role";
const MODULE_PATH: string = "./0003-link-member-role.js";

const MARKER_OWNER = "MARKER_OWNER_HU1497";
const MARKER_EDITOR = "MARKER_EDITOR_HU1497";
const MARKER_VIEWER = "MARKER_VIEWER_HU1497";
const MARKER_MEMBER_A = "MARKER_MEMBER_A_HU1497";
const MARKER_MEMBER_B = "MARKER_MEMBER_B_HU1497";

/** Loaded on demand, so each case fails on its own assertion. */
const load = async (): Promise<Migration> => {
	const mod = (await import(MODULE_PATH)) as { default: Migration };
	return mod.default;
};

const initial = () => ({
	"events/single": {
		title: "Single",
		userId: MARKER_OWNER,
		memberIds: [MARKER_OWNER, MARKER_MEMBER_A],
		roles: {
			[MARKER_MEMBER_A]: "reader",
		},
	},
	"events/mixed": {
		title: "Mixed",
		userId: MARKER_OWNER,
		memberIds: [
			MARKER_OWNER,
			MARKER_EDITOR,
			MARKER_VIEWER,
			MARKER_MEMBER_A,
			MARKER_MEMBER_B,
		],
		roles: {
			[MARKER_EDITOR]: "editor",
			[MARKER_VIEWER]: "viewer",
			[MARKER_MEMBER_A]: "reader",
			[MARKER_MEMBER_B]: "reader",
		},
	},
	"events/clean": {
		title: "Clean",
		userId: MARKER_OWNER,
		memberIds: [MARKER_OWNER, MARKER_EDITOR, MARKER_VIEWER],
		roles: {
			[MARKER_EDITOR]: "editor",
			[MARKER_VIEWER]: "viewer",
		},
	},
	"events/empty-roles": {
		title: "Empty",
		userId: MARKER_OWNER,
		memberIds: [MARKER_OWNER],
		roles: {},
	},
	"events/no-roles": {
		title: "Legacy",
		userId: MARKER_OWNER,
	},
	"events/null-roles": {
		title: "Null roles",
		userId: MARKER_OWNER,
		roles: null,
	},
	"events/array-roles": {
		title: "Array roles",
		userId: MARKER_OWNER,
		roles: ["reader"],
	},
	"eventInvites/e1_u1": {
		eventId: "e1",
		inviteeUid: MARKER_MEMBER_A,
		role: "reader",
	},
	"userProfiles/u1": {
		roles: {
			[MARKER_MEMBER_A]: "reader",
		},
	},
});

const run = async (
	mem: ReturnType<typeof createInMemoryStores>,
	mode: "dry-run" | "apply" | "rollback",
) =>
	runMigrations({
		store: mem.store,
		backups: mem.backupStore,
		reader: mem.reader,
		writer: mem.writer,
		migrations: [await load()],
		mode,
	});

const snapshot = (mem: ReturnType<typeof createInMemoryStores>) =>
	structuredClone(Object.fromEntries(mem.docs));

describe(ID, () => {
	it("is named after its file and registered after 0002", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		expect(migrations.map(({ id }) => id)).toEqual([
			"0001-complete-event-end",
			"0002-notification-time-zone",
			ID,
		]);
	});

	it("dry-run counts only events with legacy link roles and writes nothing", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		const result = await run(mem, "dry-run");

		expect(result.results[0]?.counts).toEqual({ scanned: 7, changed: 2 });
		expect(snapshot(mem)).toEqual(initial());
		expect(mem.log).toEqual([]);
	});

	it("apply converts reader roles to viewer and leaves other roles and fields untouched", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		const result = await run(mem, "apply");

		expect(result.ok).toBe(true);
		expect(snapshot(mem)).toEqual({
			...initial(),
			"events/single": {
				title: "Single",
				userId: MARKER_OWNER,
				memberIds: [MARKER_OWNER, MARKER_MEMBER_A],
				roles: {
					[MARKER_MEMBER_A]: "viewer",
				},
			},
			"events/mixed": {
				title: "Mixed",
				userId: MARKER_OWNER,
				memberIds: [
					MARKER_OWNER,
					MARKER_EDITOR,
					MARKER_VIEWER,
					MARKER_MEMBER_A,
					MARKER_MEMBER_B,
				],
				roles: {
					[MARKER_EDITOR]: "editor",
					[MARKER_VIEWER]: "viewer",
					[MARKER_MEMBER_A]: "viewer",
					[MARKER_MEMBER_B]: "viewer",
				},
			},
		});
	});

	it("backs each event up before updating its roles", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		await run(mem, "apply");

		expect(mem.log).toEqual([
			`backup ${ID} events/mixed`,
			"update events/mixed",
			`backup ${ID} events/single`,
			"update events/single",
			`ledger ${ID} applied`,
		]);
		expect(mem.backups.get(ID)?.get("events/single")).toEqual({
			path: "events/single",
			before: initial()["events/single"],
			fields: ["roles"],
		});
	});

	it("is idempotent: running up again changes nothing", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());
		await run(mem, "apply");
		const after = snapshot(mem);
		const migration = await load();
		const changed: string[] = [];

		await migration.up({
			scan: (collection) => mem.reader.scan(collection),
			async update(path) {
				changed.push(path);
			},
		});

		expect(changed).toEqual([]);
		expect(snapshot(mem)).toEqual(after);
	});

	it("rollback restores the previous roles and preserves later edits to other fields", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());
		await run(mem, "apply");
		await mem.writer.update("events/single", { title: "Edited" });

		const result = await run(mem, "rollback");

		expect(result.ok).toBe(true);
		expect(snapshot(mem)).toEqual({
			...initial(),
			"events/single": {
				...initial()["events/single"],
				title: "Edited",
			},
		});
	});
});
