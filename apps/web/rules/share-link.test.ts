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
	serverTimestamp,
	setDoc,
	updateDoc,
	writeBatch,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";

// ADR 0038: share links and rate limit counters are server only. No client,
// whatever its relation to the event, reaches either collection.

const OWNER = "owner-uid";
const EDITOR = "editor-uid";
const READER = "reader-uid";

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-share-link-test",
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
	await env.withSecurityRulesDisabled(async (ctx) => {
		const db = ctx.firestore();
		await setDoc(doc(db, "events/e1"), {
			title: "Concert",
			description: "",
			location: "Madrid",
			userId: OWNER,
			memberIds: [OWNER, EDITOR, READER],
			roles: { [EDITOR]: "editor", [READER]: "viewer" },
		});
		await setDoc(doc(db, "eventShareLinks/l1"), { eventId: "e1" });
		await setDoc(doc(db, "rateLimits/r1"), { count: 1 });
	});
});

const verified = (uid: string, claims: object = {}) =>
	env.authenticatedContext(uid, { email_verified: true, ...claims });

const CALLERS = [
	["anonymous", () => env.unauthenticatedContext()],
	["a verified stranger", () => verified("stranger-uid")],
	["the owner", () => verified(OWNER)],
	["an editor", () => verified(EDITOR)],
	["a reader", () => verified(READER)],
	["an admin", () => verified("admin-uid", { admin: true })],
] as const;

test("positive control: the owner reads the event the link belongs to", async () => {
	const db = verified(OWNER).firestore();
	await assertSucceeds(getDoc(doc(db, "events/e1")));
});

// The role value the share link function writes for who joins through it.
test("the owner edits the event and removes a member with the link's role value", async () => {
	const db = verified(OWNER).firestore();
	const event = doc(db, "events/e1");
	await assertSucceeds(
		updateDoc(event, { title: "Concert night", updatedBy: OWNER }),
	);

	// ADR 0015: a removal leaves a tombstone in the same write.
	const removal = writeBatch(db);
	removal.update(event, {
		memberIds: [OWNER, EDITOR],
		roles: { [EDITOR]: "editor" },
		updatedBy: OWNER,
	});
	removal.set(doc(db, `eventInvites/e1_${READER}`), {
		eventId: "e1",
		inviteeUid: READER,
		invitedBy: OWNER,
		status: "removed",
		decidedAt: serverTimestamp(),
	});
	await assertSucceeds(removal.commit());
});

describe.each([
	["eventShareLinks", "l1"],
	["rateLimits", "r1"],
])("%s is closed to clients", (name, id) => {
	test.each(CALLERS)("to %s", async (_caller, context) => {
		const db = context().firestore();
		const existing = doc(db, name, id);

		await assertFails(getDoc(existing));
		await assertFails(getDocs(collection(db, name)));
		await assertFails(setDoc(doc(db, name, "new"), { eventId: "e1" }));
		await assertFails(updateDoc(existing, { eventId: "e1" }));
		await assertFails(deleteDoc(existing));
	});
});
