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
	setDoc,
	Timestamp,
	updateDoc,
} from "firebase/firestore";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";

// HU-891 / ADR 0035: shared suggested information for public events.
// Readable by verified accounts by exact key; never writable from clients.

const ME = "me-uid";
const OTHER = "other-uid";
const COLLECTION = "suggestedInfo";
const DOC_KEY = "a".repeat(64);
const MISSING_KEY = "b".repeat(64);
const DOC_PATH = `${COLLECTION}/${DOC_KEY}`;
const MISSING_PATH = `${COLLECTION}/${MISSING_KEY}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-suggested-info-test",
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

const verified = (uid = ME, claims: Record<string, unknown> = {}) =>
	env
		.authenticatedContext(uid, { email_verified: true, ...claims })
		.firestore();
const unverified = (uid = ME) =>
	env.authenticatedContext(uid, { email_verified: false }).firestore();
const withoutVerifiedClaim = (uid = ME) =>
	env.authenticatedContext(uid).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

const suggestedInfoDoc = (over: Record<string, unknown> = {}) => ({
	infoUrlKey: DOC_KEY,
	infoUrl: "https://example.com/festival/2026",
	links: [{ label: "Tickets", url: "https://tickets.example/festival" }],
	sources: [
		{
			title: "Festival Official Page",
			url: "https://example.com/festival/2026",
		},
	],
	updatedAt: Timestamp.fromDate(new Date("2026-12-24T10:00:00.000Z")),
	expiresAt: Timestamp.fromDate(new Date("2027-01-23T10:00:00.000Z")),
	...over,
});

const seed = (
	path = DOC_PATH,
	data: Record<string, unknown> = suggestedInfoDoc(),
) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), path), data),
	);

describe("suggestedInfo: reads", () => {
	test("verified accounts can read an existing document by key", async () => {
		await seed();

		const firstSnap = await assertSucceeds(getDoc(doc(verified(ME), DOC_PATH)));
		expect(firstSnap.exists()).toBe(true);
		expect(firstSnap.data()?.["infoUrl"]).toBe(
			"https://example.com/festival/2026",
		);

		const secondSnap = await assertSucceeds(
			getDoc(doc(verified(OTHER), DOC_PATH)),
		);
		expect(secondSnap.exists()).toBe(true);
		expect(secondSnap.data()?.["infoUrlKey"]).toBe(DOC_KEY);
	});

	test("a verified account can look up a missing key", async () => {
		const snap = await assertSucceeds(getDoc(doc(verified(ME), MISSING_PATH)));
		expect(snap.exists()).toBe(false);
	});

	test("an unverified account cannot read or list suggested info", async () => {
		await seed();

		for (const db of [unverified(ME), withoutVerifiedClaim(ME)]) {
			await expect(
				assertFails(getDoc(doc(db, DOC_PATH))),
			).resolves.toBeDefined();
			await expect(
				assertFails(getDoc(doc(db, MISSING_PATH))),
			).resolves.toBeDefined();
			await expect(
				assertFails(getDocs(collection(db, COLLECTION))),
			).resolves.toBeDefined();
		}
	});

	test("an unauthenticated caller cannot read or list suggested info", async () => {
		await seed();
		const anon = anonymous();

		await expect(
			assertFails(getDoc(doc(anon, DOC_PATH))),
		).resolves.toBeDefined();
		await expect(
			assertFails(getDoc(doc(anon, MISSING_PATH))),
		).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(collection(anon, COLLECTION))),
		).resolves.toBeDefined();
	});

	test("nobody can list the whole collection, not even a verified account", async () => {
		await seed();

		await expect(
			assertFails(getDocs(collection(verified(ME), COLLECTION))),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				getDocs(collection(verified(ME, { admin: true }), COLLECTION)),
			),
		).resolves.toBeDefined();
	});
});

describe("suggestedInfo: writes", () => {
	test.each([
		["a verified account", () => verified(ME)],
		["a verified premium account", () => verified(ME, { premium: true })],
		["a verified admin account", () => verified(ME, { admin: true })],
		["an unverified account", () => unverified(ME)],
		["an unauthenticated caller", anonymous],
	])("%s cannot create, update or delete suggested info", async (_, getDb) => {
		const db = getDb();

		await expect(
			assertFails(setDoc(doc(db, DOC_PATH), suggestedInfoDoc())),
		).resolves.toBeDefined();
		await expect(
			assertFails(addDoc(collection(db, COLLECTION), suggestedInfoDoc())),
		).resolves.toBeDefined();

		await seed();

		await expect(
			assertFails(
				setDoc(
					doc(db, DOC_PATH),
					suggestedInfoDoc({ infoUrl: "https://example.com/other" }),
				),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(doc(db, DOC_PATH), { links: [] })),
		).resolves.toBeDefined();
		await expect(
			assertFails(deleteDoc(doc(db, DOC_PATH))),
		).resolves.toBeDefined();
	});

	test("the admin SDK path (rules disabled) can still write it", async () => {
		await expect(assertSucceeds(seed())).resolves.toBeUndefined();
	});
});
