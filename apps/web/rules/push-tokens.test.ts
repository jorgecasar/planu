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
	query,
	serverTimestamp,
	setDoc,
	Timestamp,
	updateDoc,
	where,
} from "firebase/firestore";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";

// HU-893: device push tokens, one document per device, private to its account.

const ME = "me-uid";
const OTHER = "other-uid";
const DOC_ID = "device-1";
const MINE = `pushTokens/${DOC_ID}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-push-tokens-test",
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

const db = (uid = ME, verified = true) =>
	env.authenticatedContext(uid, { email_verified: verified }).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

const fakeDevice = (label: string) => `MARKER_PUSH_${label}`;

const tokenDoc = (over: Record<string, unknown> = {}) => ({
	userId: ME,
	token: fakeDevice("DEVICE_1"),
	createdAt: serverTimestamp(),
	...over,
});

const seed = (path = MINE, data: Record<string, unknown> = tokenDoc()) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), path), data),
	);

const create = (data: Record<string, unknown>) => setDoc(doc(db(), MINE), data);

describe("pushTokens: owner", () => {
	test("verified owner creates, reads, lists and deletes their own token", async () => {
		await expect(assertSucceeds(create(tokenDoc()))).resolves.toBeUndefined();

		const snap = await assertSucceeds(getDoc(doc(db(), MINE)));
		expect(snap.exists()).toBe(true);

		const list = await assertSucceeds(
			getDocs(query(collection(db(), "pushTokens"), where("userId", "==", ME))),
		);
		expect(list.docs.map((entry) => entry.id)).toEqual([DOC_ID]);

		await expect(
			assertSucceeds(deleteDoc(doc(db(), MINE))),
		).resolves.toBeUndefined();
	});

	test("unverified owner reads, lists and deletes their own token", async () => {
		await seed();
		const unverified = db(ME, false);

		const snap = await assertSucceeds(getDoc(doc(unverified, MINE)));
		expect(snap.exists()).toBe(true);

		const list = await assertSucceeds(
			getDocs(
				query(collection(unverified, "pushTokens"), where("userId", "==", ME)),
			),
		);
		expect(list.docs.map((entry) => entry.id)).toEqual([DOC_ID]);

		await expect(
			assertSucceeds(deleteDoc(doc(unverified, MINE))),
		).resolves.toBeUndefined();
	});

	test("accepts a token up to the 4096-character cap", async () => {
		await expect(
			assertSucceeds(create(tokenDoc({ token: "a".repeat(4096) }))),
		).resolves.toBeUndefined();
	});

	test("unverified owner cannot create a token", async () => {
		await expect(
			assertFails(setDoc(doc(db(ME, false), MINE), tokenDoc())),
		).resolves.toBeDefined();
	});

	test("owner cannot update an existing token", async () => {
		await seed();
		await expect(
			assertFails(
				updateDoc(doc(db(), MINE), { token: fakeDevice("DEVICE_2") }),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				setDoc(doc(db(), MINE), tokenDoc({ token: fakeDevice("DEVICE_2") })),
			),
		).resolves.toBeDefined();
	});
});

describe("pushTokens: anyone else", () => {
	test("cannot create a token with another account's userId", async () => {
		await expect(
			assertFails(setDoc(doc(db(ME), MINE), tokenDoc({ userId: OTHER }))),
		).resolves.toBeDefined();
		await expect(
			assertFails(setDoc(doc(db(OTHER), MINE), tokenDoc({ userId: ME }))),
		).resolves.toBeDefined();
	});

	test("another account cannot read, list, update or delete someone else's token", async () => {
		await seed();
		const other = db(OTHER);

		await expect(assertFails(getDoc(doc(other, MINE)))).resolves.toBeDefined();
		await expect(
			assertFails(
				getDocs(
					query(collection(other, "pushTokens"), where("userId", "==", ME)),
				),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(doc(other, MINE), { token: fakeDevice("OTHER") })),
		).resolves.toBeDefined();
		await expect(
			assertFails(deleteDoc(doc(other, MINE))),
		).resolves.toBeDefined();
	});

	test("an unauthenticated caller cannot create, read, list, update or delete tokens", async () => {
		const anon = anonymous();

		await expect(
			assertFails(setDoc(doc(anon, MINE), tokenDoc())),
		).resolves.toBeDefined();

		await seed();

		await expect(assertFails(getDoc(doc(anon, MINE)))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(collection(anon, "pushTokens"))),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				getDocs(
					query(collection(anon, "pushTokens"), where("userId", "==", ME)),
				),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(doc(anon, MINE), { token: fakeDevice("ANON") })),
		).resolves.toBeDefined();
		await expect(
			assertFails(deleteDoc(doc(anon, MINE))),
		).resolves.toBeDefined();
	});

	test("nobody can list the collection unfiltered, not even the owner", async () => {
		await seed();
		await expect(
			assertFails(getDocs(collection(db(), "pushTokens"))),
		).resolves.toBeDefined();
	});
});

describe("pushTokens: shape", () => {
	const invalid: [string, Record<string, unknown>][] = [
		["an extra field", { extra: 1 }],
		["a client createdAt", { createdAt: Timestamp.fromMillis(0) }],
		["an empty token", { token: "" }],
		["a non-string token", { token: 123 }],
		["a token past the 4096-character cap", { token: "a".repeat(4097) }],
	];

	test.each(invalid)("create rejects %s", async (_, over) => {
		await expect(assertFails(create(tokenDoc(over)))).resolves.toBeDefined();
	});

	test.each(Object.keys(tokenDoc()))(
		"create rejects a missing %s",
		async (field) => {
			const data: Record<string, unknown> = tokenDoc();
			delete data[field];
			await expect(assertFails(create(data))).resolves.toBeDefined();
		},
	);
});
