import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	collection,
	doc,
	getDoc,
	getDocs,
	setDoc,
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

/** `userProfiles.username` is written by the server only. */
const ANA = "ana-uid";
const ATTACKER = "attacker-uid";
const PROFILE = `userProfiles/${ANA}`;
const PUBLISHED = { displayName: "Ana", photoURL: "" };

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-directory-test",
		firestore: {
			host: "localhost",
			port: Number(process.env["VITE_EMULATOR_FIRESTORE_PORT"] ?? 8181),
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

const as = (uid: string) =>
	env.authenticatedContext(uid, { email_verified: true }).firestore();

/** Stores the profile the way the server does: without rules. */
const seed = (data: Record<string, string>) =>
	env.withSecurityRulesDisabled(async (ctx) => {
		await setDoc(doc(ctx.firestore(), PROFILE), data);
	});

const stored = async () => (await getDoc(doc(as(ANA), PROFILE))).data();

describe("a profile without a username", () => {
	test("cannot be created carrying one", async () => {
		await assertFails(
			setDoc(doc(as(ANA), PROFILE), { ...PUBLISHED, username: "ana" }),
		);
	});

	test("cannot get one added by its owner", async () => {
		await seed(PUBLISHED);
		await assertFails(updateDoc(doc(as(ANA), PROFILE), { username: "ana" }));
	});

	test("is published with merge", async () => {
		await assertSucceeds(
			setDoc(doc(as(ANA), PROFILE), PUBLISHED, { merge: true }),
		);
	});
});

describe("a profile with a username", () => {
	beforeEach(async () => {
		await seed({ ...PUBLISHED, username: "ana" });
	});

	test("the owner cannot change it", async () => {
		await assertFails(updateDoc(doc(as(ANA), PROFILE), { username: "other" }));
	});

	test("the owner cannot remove it by overwriting", async () => {
		await assertFails(setDoc(doc(as(ANA), PROFILE), PUBLISHED));
	});

	test("a merge publish keeps it", async () => {
		await assertSucceeds(
			setDoc(
				doc(as(ANA), PROFILE),
				{ displayName: "Ana B.", photoURL: "" },
				{ merge: true },
			),
		);
		expect(await stored()).toEqual({
			displayName: "Ana B.",
			photoURL: "",
			username: "ana",
		});
	});

	test("another user cannot write it", async () => {
		await assertFails(
			setDoc(doc(as(ATTACKER), PROFILE), PUBLISHED, { merge: true }),
		);
	});

	test("the profiles still cannot be listed", async () => {
		await assertFails(getDocs(collection(as(ANA), "userProfiles")));
	});
});

describe("a profile the server created with only the username", () => {
	test("is completed by its owner", async () => {
		await seed({ username: "ana" });
		await assertSucceeds(
			setDoc(doc(as(ANA), PROFILE), PUBLISHED, { merge: true }),
		);
		expect(await stored()).toEqual({ ...PUBLISHED, username: "ana" });
	});
});
