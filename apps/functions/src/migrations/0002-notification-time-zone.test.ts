import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "./in-memory-stores.js";
import { migrations } from "./index.js";
import { runMigrations } from "./runner.js";

const ID = "0002-notification-time-zone";
const ZONE = "Europe/Madrid";
const UPDATED = new Date("2026-12-01T10:00:00Z");

/** Loaded on demand, so each case fails on its own assertion. */
const load = async () =>
	(await import("./0002-notification-time-zone.js")).default;

const settings = (over: Record<string, unknown> = {}) => ({
	invitations: true,
	expiring: false,
	starting: true,
	expiringLeadMin: 60,
	startingLeadMin: 15,
	consentVersion: 1,
	updatedAt: UPDATED,
	...over,
});

const { consentVersion: _, ...withoutConsent } = settings();

const initial = () => ({
	"notificationSettings/missing": settings(),
	"notificationSettings/later": settings({ consentVersion: 2 }),
	"notificationSettings/zoned": settings({
		timeZone: "America/Argentina/Buenos_Aires",
	}),
	"notificationSettings/refused": settings({ consentVersion: 0 }),
	"notificationSettings/noconsent": withoutConsent,
	"userProfiles/u1": { consentVersion: 1 },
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
	it("is named after its file and registered after 0001", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		expect(migrations.map(({ id }) => id)).toEqual([
			"0001-complete-event-end",
			ID,
			"0003-link-member-role",
		]);
	});

	it("dry-run counts the consented settings without a zone and writes nothing", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		const result = await run(mem, "dry-run");

		expect(result.results[0]?.counts).toEqual({ scanned: 5, changed: 2 });
		expect(snapshot(mem)).toEqual(initial());
		expect(mem.log).toEqual([]);
	});

	it("apply sets Europe/Madrid and changes nothing else", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		const result = await run(mem, "apply");

		expect(result.ok).toBe(true);
		expect(snapshot(mem)).toEqual({
			...initial(),
			"notificationSettings/missing": settings({ timeZone: ZONE }),
			"notificationSettings/later": settings({
				consentVersion: 2,
				timeZone: ZONE,
			}),
		});
	});

	it("backs each document up before changing it", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());

		await run(mem, "apply");

		expect(mem.log).toEqual([
			`backup ${ID} notificationSettings/later`,
			"update notificationSettings/later",
			`backup ${ID} notificationSettings/missing`,
			"update notificationSettings/missing",
			`ledger ${ID} applied`,
		]);
		expect(mem.backups.get(ID)?.get("notificationSettings/missing")).toEqual({
			path: "notificationSettings/missing",
			before: settings(),
			fields: ["timeZone"],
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

	it("rollback removes only the zone it added", async () => {
		await expect(load()).resolves.toHaveProperty("id", ID);
		const mem = createInMemoryStores(initial());
		await run(mem, "apply");
		// Edited by the person after the migration: must survive the rollback.
		await mem.writer.update("notificationSettings/missing", {
			expiring: true,
		});

		const result = await run(mem, "rollback");

		expect(result.ok).toBe(true);
		expect(snapshot(mem)).toEqual({
			...initial(),
			"notificationSettings/missing": settings({ expiring: true }),
		});
	});
});
