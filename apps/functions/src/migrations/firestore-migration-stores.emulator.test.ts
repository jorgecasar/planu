import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import completeEventEnd from "./0001-complete-event-end.js";
import {
	BACKUP_COLLECTION,
	createFirestoreMigrationPorts,
	LEDGER_COLLECTION,
} from "./firestore-migration-stores.js";
import { runMigrations } from "./runner.js";

// Runs against the Firestore emulator: `npm run test:emulators`. It empties
// whole collections, so it refuses to start without the emulator (the Admin
// SDK would otherwise talk to the real project) and uses a `demo-` project id.
if (!process.env["FIRESTORE_EMULATOR_HOST"]) {
	throw new Error(
		"Refusing to run the migrations emulator test without FIRESTORE_EMULATOR_HOST",
	);
}
const app = initializeApp(
	{ projectId: "demo-planu-migrations" },
	"migrations-test",
);
const firestore = getFirestore(app, "planu");

const START = new Date("2026-12-24T19:30:00Z");

const run = (mode: "dry-run" | "apply" | "rollback") =>
	runMigrations({
		...createFirestoreMigrationPorts(firestore, { pageSize: 2, maxOps: 4 }),
		migrations: [completeEventEnd],
		mode,
	});

describe("migrations against Firestore", () => {
	beforeEach(async () => {
		await firestore.recursiveDelete(firestore.collection("events"));
		await firestore.recursiveDelete(firestore.collection(LEDGER_COLLECTION));
		await firestore.recursiveDelete(firestore.collection(BACKUP_COLLECTION));
		const at = Timestamp.fromDate(START);
		await firestore.doc("events/allday").set({ startDate: at, allDay: true });
		await firestore.doc("events/timed").set({ startDate: at, allDay: false });
		await firestore.doc("events/legacy").set({ startDate: at });
		await firestore.doc("events/done").set({ startDate: at, endDate: at });
		await firestore.doc("events/undated").set({ title: "x" });
	});
	afterAll(async () => {
		await deleteApp(app);
	});

	it("dry-run writes nothing", async () => {
		const result = await run("dry-run");

		expect(result.results[0]?.counts).toEqual({ scanned: 5, changed: 3 });
		expect((await firestore.collection(LEDGER_COLLECTION).get()).size).toBe(0);
		expect((await firestore.doc("events/timed").get()).get("endDate")).toBe(
			undefined,
		);
	});

	it("apply completes the ends, backs them up and records it once", async () => {
		await run("apply");
		const second = await run("apply");

		expect(second.results).toEqual([]);
		const timed = await firestore.doc("events/timed").get();
		expect(timed.get("endDate").toDate()).toEqual(
			new Date(START.getTime() + 60 * 60 * 1000),
		);
		const allDay = await firestore.doc("events/allday").get();
		expect(allDay.get("endDate").toDate()).toEqual(START);
		const ledger = await firestore
			.doc(`${LEDGER_COLLECTION}/0001-complete-event-end`)
			.get();
		expect(ledger.get("status")).toBe("applied");
		const backups = await firestore
			.collection(`${BACKUP_COLLECTION}/0001-complete-event-end/docs`)
			.get();
		expect(backups.size).toBe(3);
	});

	it("rollback removes the added ends", async () => {
		await run("apply");

		const result = await run("rollback");

		expect(result.ok).toBe(true);
		expect((await firestore.doc("events/timed").get()).get("endDate")).toBe(
			undefined,
		);
		expect(
			(await firestore.doc("events/done").get()).get("endDate").toDate(),
		).toEqual(START);
		const ledger = await firestore
			.doc(`${LEDGER_COLLECTION}/0001-complete-event-end`)
			.get();
		expect(ledger.get("status")).toBe("rolled-back");
	});
});
