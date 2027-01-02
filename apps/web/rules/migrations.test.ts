import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	collection,
	deleteDoc,
	doc,
	getDoc,
	getDocs,
	setDoc,
	updateDoc,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";

// HU-787 / ADR 0033: the migration ledger and backups are server only.

const ME = "me-uid";
const LEDGER = "_migrations/0001-complete-event-end";
const BACKUP = "_migrationBackups/0001-complete-event-end/docs/events%2Fe1";

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-migrations-test",
		firestore: {
			host: "localhost",
			port: 8181,
			rules: readFileSync("../../firestore.rules", "utf8"),
		},
	});
});

afterAll(async () => {
	await env?.cleanup();
});

beforeEach(async () => {
	await env.clearFirestore();
});

const seed = () =>
	env.withSecurityRulesDisabled(async (ctx) => {
		await setDoc(doc(ctx.firestore(), LEDGER), { status: "applied" });
		await setDoc(doc(ctx.firestore(), BACKUP), {
			path: "events/e1",
			before: { userId: ME },
			fields: ["endDate"],
		});
	});

const contexts = () => [
	env.authenticatedContext(ME, { email_verified: true }).firestore(),
	env.authenticatedContext(ME, { admin: true }).firestore(),
	env.unauthenticatedContext().firestore(),
];

describe("migration ledger and backups", () => {
	test("nobody reads or lists them, not even an admin", async () => {
		await seed();
		for (const db of contexts()) {
			await assertFails(getDoc(doc(db, LEDGER)));
			await assertFails(getDocs(collection(db, "_migrations")));
			await assertFails(getDoc(doc(db, BACKUP)));
			await assertFails(
				getDocs(
					collection(db, "_migrationBackups/0001-complete-event-end/docs"),
				),
			);
		}
	});

	test("nobody creates, updates or deletes them", async () => {
		await seed();
		for (const db of contexts()) {
			await assertFails(setDoc(doc(db, "_migrations/0002-x"), { status: "x" }));
			await assertFails(updateDoc(doc(db, LEDGER), { status: "failed" }));
			await assertFails(deleteDoc(doc(db, LEDGER)));
			await assertFails(setDoc(doc(db, BACKUP), { path: "events/e2" }));
			await assertFails(deleteDoc(doc(db, BACKUP)));
		}
	});

	test("the admin SDK path (rules disabled) can still write them", async () => {
		await assertSucceeds(seed());
	});
});
