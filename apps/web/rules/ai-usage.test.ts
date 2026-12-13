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

// HU-555 / ADR 0021: `aiUsage` is create-only for clients.

const ME = "me-uid";

const usage = (over: Record<string, unknown> = {}) => ({
	userId: ME,
	model: "gemini-2.5-flash-lite",
	promptTokenCount: 10,
	candidatesTokenCount: 5,
	totalTokenCount: 15,
	durationMs: 120,
	createdAt: serverTimestamp(),
	...over,
});

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "planu-ai-usage-test",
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

const me = () => env.authenticatedContext(ME).firestore();
const create = (data: object, db = me()) =>
	addDoc(collection(db, "aiUsage"), data);
const seed = () =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), "aiUsage/u1"), { userId: ME }),
	);

describe("creating usage", () => {
	test("a signed-in user records their own usage", async () => {
		await assertSucceeds(create(usage()));
	});

	test("an anonymous caller is refused", async () => {
		await assertFails(
			create(usage(), env.unauthenticatedContext().firestore()),
		);
	});

	test("usage under someone else's uid is refused", async () => {
		await assertFails(create(usage({ userId: "other" })));
	});

	test("an extra field is refused", async () => {
		await assertFails(create(usage({ costEur: 1 })));
	});

	test("a missing field is refused", async () => {
		const { durationMs: _omit, ...rest } = usage();
		await assertFails(create(rest));
	});

	test("negative, fractional or non-numeric counts are refused", async () => {
		await assertFails(create(usage({ promptTokenCount: -1 })));
		await assertFails(create(usage({ totalTokenCount: 1.5 })));
		await assertFails(create(usage({ durationMs: "fast" })));
	});

	test("a client-chosen timestamp is refused", async () => {
		await assertFails(create(usage({ createdAt: new Date(0) })));
	});

	test("a non-string or empty model is refused", async () => {
		await assertFails(create(usage({ model: 5 })));
		await assertFails(create(usage({ model: "" })));
	});
});

describe("reading and changing usage", () => {
	test("nobody reads, lists, updates or deletes it", async () => {
		await seed();
		const db = me();
		await assertFails(getDoc(doc(db, "aiUsage/u1")));
		await assertFails(getDocs(collection(db, "aiUsage")));
		await assertFails(updateDoc(doc(db, "aiUsage/u1"), { userId: "x" }));
		await assertFails(deleteDoc(doc(db, "aiUsage/u1")));
	});
});
