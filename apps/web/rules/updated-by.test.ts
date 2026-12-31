/**
 * Every create and update of a plan is signed by whoever writes it (HU-1356).
 * Uses the write functions of `firebase/firestore` directly, so nothing adds
 * the signature these cases leave out or forge.
 */
import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";

const OWNER = "owner-uid";
const EDITOR = "editor-uid";

const aPlan = (extra: Record<string, unknown> = {}) => ({
	title: "A plan",
	description: "",
	location: "",
	userId: OWNER,
	memberIds: [OWNER],
	roles: {},
	...extra,
});

const sharedPlan = (extra: Record<string, unknown> = {}) =>
	aPlan({
		memberIds: [OWNER, EDITOR],
		roles: { [EDITOR]: "editor" },
		...extra,
	});

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-updated-by",
		firestore: {
			rules: readFileSync("../../firestore.rules", "utf8"),
			host: "127.0.0.1",
			port: 8181,
		},
	});
});

afterAll(async () => {
	await env.cleanup();
});

beforeEach(async () => {
	await env.clearFirestore();
});

const as = (uid: string) =>
	env.authenticatedContext(uid, { email_verified: true }).firestore();

const seed = (id: string, data: Record<string, unknown>) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), "events", id), data),
	);

/** A create goes with the owner's quota counter, as the app writes it. */
function create(plan: Record<string, unknown>) {
	const db = as(OWNER);
	const batch = writeBatch(db);
	batch.set(doc(db, "events/new-plan"), plan);
	batch.set(doc(db, "userQuotas", OWNER), {
		events: 1,
		lastEventId: "new-plan",
	});
	return batch.commit();
}

describe("creating a plan", () => {
	test("is rejected without updatedBy", async () => {
		await assertFails(create(aPlan()));
	});

	test("is rejected with another uid in updatedBy", async () => {
		await assertFails(create(aPlan({ updatedBy: EDITOR })));
	});

	test("is accepted signed by the writer", async () => {
		await assertSucceeds(create(aPlan({ updatedBy: OWNER })));
	});
});

describe("updating a plan", () => {
	const ref = (uid: string) => doc(as(uid), "events/a-plan");

	beforeEach(async () => {
		await seed("a-plan", sharedPlan({ updatedBy: OWNER }));
	});

	test("an editor's change keeping the previous signature is rejected", async () => {
		await assertFails(updateDoc(ref(EDITOR), { title: "Changed" }));
	});

	test("an editor cannot sign as the owner", async () => {
		await assertFails(
			updateDoc(ref(EDITOR), { title: "Changed", updatedBy: OWNER }),
		);
	});

	test("an editor's signed change is accepted", async () => {
		await assertSucceeds(
			updateDoc(ref(EDITOR), { title: "Changed", updatedBy: EDITOR }),
		);
	});
});

describe("a plan stored before updatedBy existed", () => {
	beforeEach(async () => {
		await seed("old-plan", sharedPlan());
	});

	test("is still read", async () => {
		await assertSucceeds(getDoc(doc(as(EDITOR), "events/old-plan")));
	});

	test("gets it on its next write", async () => {
		await assertFails(
			updateDoc(doc(as(OWNER), "events/old-plan"), { title: "Changed" }),
		);
		await assertSucceeds(
			updateDoc(doc(as(OWNER), "events/old-plan"), {
				title: "Changed",
				updatedBy: OWNER,
			}),
		);
	});
});
