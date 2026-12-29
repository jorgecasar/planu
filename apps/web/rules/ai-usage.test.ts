import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	addDoc,
	collection,
	deleteDoc,
	doc,
	getDoc,
	getDocs,
	serverTimestamp,
	setDoc,
	updateDoc,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";

// HU-571 / ADR 0021: `aiUsage` has no client access; the Cloud Function writes it.

const ME = "me-uid";

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-ai-usage-test",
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

const db = () => env.authenticatedContext(ME).firestore();
const seed = () =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), "aiUsage/u1"), { userId: ME }),
	);

describe("aiUsage", () => {
	test("a signed-in user cannot create usage, not even their own", async () => {
		await assertFails(
			addDoc(collection(db(), "aiUsage"), {
				userId: ME,
				model: "gemini-2.5-flash-lite",
				totalTokenCount: 15,
				createdAt: serverTimestamp(),
			}),
		);
	});

	test("an anonymous caller cannot create it either", async () => {
		await assertFails(
			addDoc(collection(env.unauthenticatedContext().firestore(), "aiUsage"), {
				userId: ME,
			}),
		);
	});

	test("nobody reads, lists, updates or deletes it", async () => {
		await seed();
		await assertFails(getDoc(doc(db(), "aiUsage/u1")));
		await assertFails(getDocs(collection(db(), "aiUsage")));
		await assertFails(updateDoc(doc(db(), "aiUsage/u1"), { userId: "x" }));
		await assertFails(deleteDoc(doc(db(), "aiUsage/u1")));
	});

	test("nobody touches the per-day cap counters either", async () => {
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), "aiQuota/u1_20261213"), { userId: ME }),
		);
		await assertFails(getDoc(doc(db(), "aiQuota/u1_20261213")));
		await assertFails(
			setDoc(doc(db(), `aiQuota/${ME}_20261213`), { userId: ME, count: 0 }),
		);
		await assertFails(deleteDoc(doc(db(), "aiQuota/u1_20261213")));
	});

	test("nobody touches the admin audit trail, not even an admin", async () => {
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), "adminAudit/a1"), { actorUid: "x" }),
		);
		const adminDb = env.authenticatedContext(ME, { admin: true }).firestore();
		await assertFails(getDoc(doc(adminDb, "adminAudit/a1")));
		await assertFails(getDocs(collection(adminDb, "adminAudit")));
		await assertFails(
			addDoc(collection(adminDb, "adminAudit"), { actorUid: ME }),
		);
		await assertFails(
			updateDoc(doc(adminDb, "adminAudit/a1"), { actorUid: ME }),
		);
		await assertFails(deleteDoc(doc(adminDb, "adminAudit/a1")));
		await assertFails(getDoc(doc(db(), "adminAudit/a1")));
	});

	test("the admin SDK path (rules disabled) can still write it", async () => {
		await assertSucceeds(seed());
	});
});
