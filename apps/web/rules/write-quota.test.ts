import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import {
	initializeTestEnvironment,
	setDoc,
	writeBatch,
} from "./support/stamped-writes.js";

// HU-543 / ADR 0020: a per-user cap on events, kept in `userQuotas/{uid}` and
// moved in the same batch as the event it counts. 500 is the provisional cap.

const ME = "me-uid";
const OTHER = "other-uid";
const CAP = 500;
const QUOTA = `userQuotas/${ME}`;

const anEvent = (userId = ME) => ({
	title: "Concert",
	description: "",
	location: "",
	userId,
	memberIds: [userId],
	roles: {},
	createdAt: serverTimestamp(),
});

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-write-quota-test",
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

const me = (verified = true) =>
	env.authenticatedContext(ME, { email_verified: verified }).firestore();
const seed = (path: string, data: object) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), path), data),
	);

/** An event and the counter move, exactly as the client writes them. */
function createCounted(count = 1, lastEventId = "e1") {
	const db = me();
	const batch = writeBatch(db);
	batch.set(doc(db, "events", "e1"), anEvent());
	batch.set(doc(db, QUOTA), {
		events: count,
		lastEventId,
	});
	return batch.commit();
}

function deleteCounted(count: number) {
	const db = me();
	const batch = writeBatch(db);
	batch.delete(doc(db, "events", "e1"));
	batch.set(doc(db, QUOTA), {
		events: count,
		lastEventId: "e1",
	});
	return batch.commit();
}

describe("creating events", () => {
	test("an event with the counter moving to 1 is accepted", async () => {
		await assertSucceeds(createCounted());
	});

	test("an event without touching the counter is denied", async () => {
		await assertFails(setDoc(doc(me(), "events", "e1"), anEvent()));
	});

	test("the counter may not jump by more than one", async () => {
		await assertFails(createCounted(5));
	});

	test("the counter must name the event it counts", async () => {
		await assertFails(createCounted(1, "another"));
	});

	test("one counter move cannot pay for two events", async () => {
		const db = me();
		const batch = writeBatch(db);
		batch.set(doc(db, "events", "e1"), anEvent());
		batch.set(doc(db, "events", "e2"), anEvent());
		batch.set(doc(db, QUOTA), { events: 1, lastEventId: "e1" });
		await assertFails(batch.commit());
	});

	test("the event that reaches the cap is accepted", async () => {
		await seed(QUOTA, { events: CAP - 1, lastEventId: "x" });
		await assertSucceeds(createCounted(CAP));
	});

	test("the event past the cap is denied", async () => {
		await seed(QUOTA, { events: CAP, lastEventId: "x" });
		await assertFails(createCounted(CAP + 1));
	});

	test("freeing a slot by deleting an event lets the next one in", async () => {
		await seed(QUOTA, { events: CAP, lastEventId: "x" });
		await seed("events/e1", anEvent());
		await assertSucceeds(deleteCounted(CAP - 1));
		const db = me();
		const batch = writeBatch(db);
		batch.set(doc(db, "events", "e2"), anEvent());
		batch.set(doc(db, QUOTA), { events: CAP, lastEventId: "e2" });
		await assertSucceeds(batch.commit());
	});
});

describe("the counter document", () => {
	test("cannot be reset without deleting an event", async () => {
		await seed(QUOTA, { events: CAP, lastEventId: "x" });
		await assertFails(
			setDoc(doc(me(), QUOTA), { events: 0, lastEventId: "x" }),
		);
	});

	test("cannot be lowered naming an event that still exists", async () => {
		await seed(QUOTA, { events: CAP, lastEventId: "x" });
		await seed("events/e1", anEvent());
		const db = me();
		await assertFails(
			setDoc(doc(db, QUOTA), { events: CAP - 1, lastEventId: "e1" }),
		);
	});

	test("cannot be lowered naming someone else's deleted event", async () => {
		await seed(QUOTA, { events: CAP, lastEventId: "x" });
		await seed("events/e1", anEvent(OTHER));
		const db = me();
		const batch = writeBatch(db);
		batch.delete(doc(db, "events", "e1"));
		batch.set(doc(db, QUOTA), { events: CAP - 1, lastEventId: "e1" });
		await assertFails(batch.commit());
	});

	test("cannot carry extra fields", async () => {
		const db = me();
		const batch = writeBatch(db);
		batch.set(doc(db, "events", "e1"), anEvent());
		batch.set(doc(db, QUOTA), {
			events: 1,
			lastEventId: "e1",
			filler: "x",
		});
		await assertFails(batch.commit());
	});

	test("is not writable by someone else, nor readable by them", async () => {
		await seed(QUOTA, { events: 3, lastEventId: "x" });
		const other = env
			.authenticatedContext(OTHER, { email_verified: true })
			.firestore();
		await assertFails(
			setDoc(doc(other, QUOTA), { events: 0, lastEventId: "x" }),
		);
		await assertFails(deleteDoc(doc(other, QUOTA)));
	});

	test("its owner cannot erase it while it still counts events", async () => {
		// Erasing it would reset the count and so the cap (ADR 0020).
		await seed(QUOTA, { events: 3, lastEventId: "x" });
		await assertFails(deleteDoc(doc(me(), QUOTA)));
		await assertFails(deleteDoc(doc(me(false), QUOTA)));
	});

	test("its owner can erase it once it counts none", async () => {
		await seed(QUOTA, { events: 0, lastEventId: "x" });
		await assertSucceeds(deleteDoc(doc(me(false), QUOTA)));
	});

	test("its owner can read it", async () => {
		await seed(QUOTA, { events: 3, lastEventId: "x" });
		await assertSucceeds(getDoc(doc(me(false), QUOTA)));
	});
});
