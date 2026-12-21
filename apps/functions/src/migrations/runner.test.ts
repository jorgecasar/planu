import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "./in-memory-stores.js";
import { runMigrations } from "./runner.js";
import type { DocData, Migration } from "./types.js";

const NOW = new Date("2026-12-20T10:00:00Z");

/** Sets `flag: true` on every `items` document that lacks it. */
function flagMigration(id: string, field = "flag"): Migration {
	return {
		id,
		description: `sets ${field}`,
		async up(ctx) {
			for await (const doc of ctx.scan("items")) {
				if (doc.data[field] !== true) {
					await ctx.update(doc.path, { [field]: true });
				}
			}
		},
		async down(ctx) {
			await ctx.restoreBackups();
		},
	};
}

function setup(
	initial: Record<string, DocData> = {
		"items/a": { n: 1 },
		"items/b": { n: 2 },
	},
) {
	const mem = createInMemoryStores(initial);
	const run = (
		migrations: Migration[],
		mode: "dry-run" | "apply" | "rollback",
		limit?: number,
	) =>
		runMigrations({
			store: mem.store,
			backups: mem.backupStore,
			reader: mem.reader,
			writer: mem.writer,
			migrations,
			mode,
			now: () => NOW,
			...(limit === undefined ? {} : { limit }),
		});
	return { mem, run };
}

describe("runMigrations: dry-run", () => {
	it("counts what would change and writes nothing, not even the ledger", async () => {
		const { mem, run } = setup({
			"items/a": { n: 1 },
			"items/b": { n: 2, flag: true },
		});

		const result = await run([flagMigration("0001-flag")], "dry-run");

		expect(result.ok).toBe(true);
		expect(result.results).toEqual([
			{
				id: "0001-flag",
				status: "would-apply",
				counts: { scanned: 2, changed: 1 },
			},
		]);
		expect(mem.log).toEqual([]);
		expect(mem.docs.get("items/a")).toEqual({ n: 1 });
	});

	it("skips migrations already in the ledger", async () => {
		const { mem, run } = setup();
		await run([flagMigration("0001-flag")], "apply");
		mem.log.length = 0;

		const result = await run(
			[flagMigration("0001-flag"), flagMigration("0002-other", "other")],
			"dry-run",
		);

		expect(result.results.map((r) => r.id)).toEqual(["0002-other"]);
		expect(mem.log).toEqual([]);
	});
});

describe("runMigrations: apply", () => {
	it("backs each document up before changing it and records the result", async () => {
		const { mem, run } = setup();

		const result = await run([flagMigration("0001-flag")], "apply");

		expect(result.ok).toBe(true);
		expect(mem.log).toEqual([
			"backup 0001-flag items/a",
			"update items/a",
			"backup 0001-flag items/b",
			"update items/b",
			"ledger 0001-flag applied",
		]);
		expect(mem.docs.get("items/a")).toEqual({ n: 1, flag: true });
		expect(mem.backups.get("0001-flag")?.get("items/a")).toEqual({
			path: "items/a",
			before: { n: 1 },
			fields: ["flag"],
		});
		expect(mem.ledger.get("0001-flag")).toEqual({
			id: "0001-flag",
			status: "applied",
			appliedAt: NOW,
			counts: { scanned: 2, changed: 2 },
			error: null,
		});
		expect(mem.flushes).toBeGreaterThan(0);
	});

	it("never runs an applied migration again", async () => {
		const { mem, run } = setup();
		await run([flagMigration("0001-flag")], "apply");
		mem.log.length = 0;

		const result = await run([flagMigration("0001-flag")], "apply");

		expect(result.ok).toBe(true);
		expect(result.results).toEqual([]);
		expect(mem.log).toEqual([]);
	});

	it("applies pending migrations in id order, whatever the list order", async () => {
		const { mem, run } = setup({ "items/a": {} });

		await run(
			[flagMigration("0002-second", "b"), flagMigration("0001-first", "a")],
			"apply",
		);

		expect(mem.log.filter((line) => line.startsWith("ledger"))).toEqual([
			"ledger 0001-first applied",
			"ledger 0002-second applied",
		]);
	});

	it("stops at the first failure, marks it failed and leaves the rest pending", async () => {
		const { mem, run } = setup();
		mem.failUpdatesOf("items/b");
		const migrations = [
			flagMigration("0001-flag"),
			flagMigration("0002-other", "other"),
		];

		const result = await run(migrations, "apply");

		expect(result.ok).toBe(false);
		expect(result.results).toEqual([
			{
				id: "0001-flag",
				status: "failed",
				counts: { scanned: 2, changed: 1 },
				error: "write refused: items/b",
			},
		]);
		expect(mem.ledger.get("0001-flag")).toMatchObject({
			status: "failed",
			appliedAt: null,
			error: "write refused: items/b",
		});
		expect(mem.ledger.has("0002-other")).toBe(false);
	});

	it("re-runs a failed migration, which only touches what is left", async () => {
		const { mem, run } = setup();
		mem.failUpdatesOf("items/b");
		await run([flagMigration("0001-flag")], "apply");
		mem.failUpdatesOf(null);

		const result = await run([flagMigration("0001-flag")], "apply");

		expect(result.ok).toBe(true);
		expect(result.results[0]).toMatchObject({
			status: "applied",
			counts: { scanned: 2, changed: 1 },
		});
		expect(mem.docs.get("items/b")).toEqual({ n: 2, flag: true });
		// The first backup of items/a is kept: it holds the original.
		expect(mem.backups.get("0001-flag")?.get("items/a")?.before).toEqual({
			n: 1,
		});
	});

	it("applies at most `limit` migrations per run", async () => {
		const { mem, run } = setup();

		await run(
			[flagMigration("0001-a", "a"), flagMigration("0002-b", "b")],
			"apply",
			1,
		);

		expect([...mem.ledger.keys()]).toEqual(["0001-a"]);
	});

	it("backs up a document `up` did not scan by reading it", async () => {
		const { mem, run } = setup({ "items/a": { n: 1 } });
		const direct: Migration = {
			id: "0001-direct",
			description: "touches one known document",
			async up(ctx) {
				await ctx.update("items/a", { n: 2 });
			},
			async down(ctx) {
				await ctx.restoreBackups();
			},
		};

		await run([direct], "apply");

		expect(mem.backups.get("0001-direct")?.get("items/a")?.before).toEqual({
			n: 1,
		});
	});

	it("does not run a migration that was rolled back", async () => {
		const { mem, run } = setup();
		await run([flagMigration("0001-flag")], "apply");
		await run([flagMigration("0001-flag")], "rollback");
		mem.log.length = 0;

		const result = await run([flagMigration("0001-flag")], "apply");

		expect(result.results).toEqual([]);
		expect(mem.log).toEqual([]);
	});
});

describe("runMigrations: rollback", () => {
	it("restores only the touched fields of the last applied migration", async () => {
		const { mem, run } = setup({ "items/a": { n: 1 }, "items/b": { n: 2 } });
		const migrations = [
			flagMigration("0001-flag"),
			flagMigration("0002-other", "other"),
		];
		await run([migrations[0] as Migration], "apply");
		const later = new Date("2026-12-21T10:00:00Z");
		await runMigrations({
			store: mem.store,
			backups: mem.backupStore,
			reader: mem.reader,
			writer: mem.writer,
			migrations,
			mode: "apply",
			now: () => later,
		});
		// A user edit after the migration survives the rollback.
		mem.docs.set("items/a", { ...mem.docs.get("items/a"), n: 9 });

		const result = await run(migrations, "rollback");

		expect(result.ok).toBe(true);
		expect(result.results).toEqual([
			{
				id: "0002-other",
				status: "rolled-back",
				counts: { scanned: 2, changed: 2, restored: 2, skipped: 0 },
			},
		]);
		expect(mem.docs.get("items/a")).toEqual({ n: 9, flag: true });
		expect(mem.docs.get("items/b")).toEqual({ n: 2, flag: true });
		expect(mem.ledger.get("0002-other")).toMatchObject({
			status: "rolled-back",
			rolledBackAt: NOW,
		});
		expect(mem.ledger.get("0001-flag")?.status).toBe("applied");
	});

	it("does not resurrect a document deleted after the migration", async () => {
		const { mem, run } = setup();
		await run([flagMigration("0001-flag")], "apply");
		mem.docs.delete("items/b");

		const result = await run([flagMigration("0001-flag")], "rollback");

		expect(result.results[0]?.counts).toMatchObject({
			restored: 1,
			skipped: 1,
		});
		expect(mem.docs.has("items/b")).toBe(false);
	});

	it("is a no-op when nothing is applied", async () => {
		const { mem, run } = setup();

		const result = await run([flagMigration("0001-flag")], "rollback");

		expect(result).toEqual({ ok: true, mode: "rollback", results: [] });
		expect(mem.log).toEqual([]);
	});

	it("undoes the partial work of a migration that failed half-way", async () => {
		const { mem, run } = setup({
			"items/a": { n: 1 },
			"items/b": { n: 2 },
		});
		mem.failUpdatesOf("items/b");
		const failed = await run([flagMigration("0001-flag")], "apply");
		expect(failed.ok).toBe(false);
		expect(mem.docs.get("items/a")).toEqual({ n: 1, flag: true });

		mem.failUpdatesOf(null);
		const result = await run([flagMigration("0001-flag")], "rollback");

		expect(result.ok).toBe(true);
		expect(result.results[0]?.status).toBe("rolled-back");
		expect(mem.docs.get("items/a")).toEqual({ n: 1 });
		expect(mem.ledger.get("0001-flag")?.status).toBe("rolled-back");
	});

	it("fails when the last applied migration is no longer in the code", async () => {
		const { run } = setup();
		await run([flagMigration("0001-flag")], "apply");

		const result = await run([], "rollback");

		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/0001-flag/);
	});

	it("keeps the migration applied and records the error when down fails", async () => {
		const { mem, run } = setup();
		const broken: Migration = {
			...flagMigration("0001-flag"),
			async down() {
				throw new Error("boom");
			},
		};
		await run([broken], "apply");

		const result = await run([broken], "rollback");

		expect(result.ok).toBe(false);
		expect(mem.ledger.get("0001-flag")).toMatchObject({
			status: "applied",
			error: "rollback: boom",
		});
	});
});

describe("runMigrations: the list of migrations", () => {
	it("rejects duplicated ids and ids that are not NNNN-kebab-case", async () => {
		const { run } = setup();

		await expect(
			run([flagMigration("0001-a"), flagMigration("0001-a")], "dry-run"),
		).rejects.toThrow(/duplicated/);
		await expect(run([flagMigration("1-a")], "dry-run")).rejects.toThrow(
			/NNNN/,
		);
	});
});
