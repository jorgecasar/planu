import { describe, expect, it } from "vitest";
import completeEventEnd, { endFor } from "./0001-complete-event-end.js";
import { createInMemoryStores } from "./in-memory-stores.js";
import { runMigrations } from "./runner.js";

const START = new Date("2026-12-24T19:30:00Z");
const HOUR = 60 * 60 * 1000;

describe("endFor", () => {
	it("ends an all-day event on its start, and a missing allDay counts as all-day", () => {
		expect(endFor({ startDate: START, allDay: true })).toEqual(START);
		expect(endFor({ startDate: START })).toEqual(START);
	});

	it("ends a timed event one hour after its start", () => {
		expect(endFor({ startDate: START, allDay: false })).toEqual(
			new Date(START.getTime() + HOUR),
		);
	});

	it("leaves events with an end, without a start or with junk alone", () => {
		expect(endFor({ startDate: START, endDate: START })).toBeNull();
		expect(endFor({ endDate: START })).toBeNull();
		expect(endFor({})).toBeNull();
		expect(endFor({ startDate: null, endDate: null })).toBeNull();
		expect(endFor({ startDate: "2026-12-24" })).toBeNull();
		expect(endFor({ startDate: new Date(Number.NaN) })).toBeNull();
	});

	it("treats an explicit null end as no end", () => {
		expect(endFor({ startDate: START, endDate: null, allDay: false })).toEqual(
			new Date(START.getTime() + HOUR),
		);
	});
});

describe("0001-complete-event-end", () => {
	const initial = () => ({
		"events/allday": { title: "Cena", startDate: START, allDay: true },
		"events/legacy": { title: "Sin bandera", startDate: START },
		"events/timed": { title: "Cine", startDate: START, allDay: false },
		"events/nullend": { title: "Nulo", startDate: START, endDate: null },
		"events/done": { title: "Hecho", startDate: START, endDate: START },
		"events/deadline": { title: "Plazo", endDate: START },
		"events/undated": { title: "Sin fechas" },
		"userProfiles/u1": { startDate: START },
	});
	const run = (
		mem: ReturnType<typeof createInMemoryStores>,
		mode: "dry-run" | "apply" | "rollback",
	) =>
		runMigrations({
			store: mem.store,
			backups: mem.backupStore,
			reader: mem.reader,
			writer: mem.writer,
			migrations: [completeEventEnd],
			mode,
		});

	it("is named after its file", () => {
		expect(completeEventEnd.id).toBe("0001-complete-event-end");
	});

	it("dry-run counts the events that only have a start", async () => {
		const mem = createInMemoryStores(initial());

		const result = await run(mem, "dry-run");

		expect(result.results[0]?.counts).toEqual({ scanned: 7, changed: 4 });
	});

	it("apply completes the end and touches nothing else", async () => {
		const mem = createInMemoryStores(initial());

		await run(mem, "apply");

		expect(mem.docs.get("events/allday")?.["endDate"]).toEqual(START);
		expect(mem.docs.get("events/legacy")?.["endDate"]).toEqual(START);
		expect(mem.docs.get("events/timed")?.["endDate"]).toEqual(
			new Date(START.getTime() + HOUR),
		);
		expect(mem.docs.get("events/nullend")?.["endDate"]).toEqual(START);
		expect(mem.docs.get("events/deadline")).toEqual({
			title: "Plazo",
			endDate: START,
		});
		expect(mem.docs.get("events/undated")).toEqual({ title: "Sin fechas" });
		expect(mem.docs.get("userProfiles/u1")).toEqual({ startDate: START });
		// No `allDay` written on legacy events: the client's default stays.
		expect(mem.docs.get("events/legacy")).not.toHaveProperty("allDay");
	});

	it("is idempotent: running up again changes nothing", async () => {
		const mem = createInMemoryStores(initial());
		await run(mem, "apply");
		const after = structuredClone([...mem.docs.entries()]);

		let changed = 0;
		await completeEventEnd.up({
			scan: (collection) => mem.reader.scan(collection),
			async update() {
				changed += 1;
			},
		});

		expect(changed).toBe(0);
		expect([...mem.docs.entries()]).toEqual(after);
	});

	it("rollback removes the end it added and keeps the explicit null", async () => {
		const mem = createInMemoryStores(initial());
		await run(mem, "apply");

		await run(mem, "rollback");

		expect(mem.docs.get("events/allday")).not.toHaveProperty("endDate");
		expect(mem.docs.get("events/timed")).not.toHaveProperty("endDate");
		expect(mem.docs.get("events/nullend")).toEqual({
			title: "Nulo",
			startDate: START,
			endDate: null,
		});
		expect(mem.docs.get("events/done")?.["endDate"]).toEqual(START);
	});
});
