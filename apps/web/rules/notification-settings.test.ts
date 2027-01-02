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
	deleteField,
	doc,
	getDoc,
	getDocs,
	serverTimestamp,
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

// HU-824: a user's notification preferences, private to that user.

const ME = "me-uid";
const OTHER = "other-uid";
const MINE = `notificationSettings/${ME}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-notification-settings-test",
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

const settings = (over: Record<string, unknown> = {}) => ({
	invitations: true,
	expiring: false,
	starting: true,
	expiringLeadMin: 1440,
	startingLeadMin: 60,
	consentVersion: 1,
	updatedAt: serverTimestamp(),
	timeZone: "Europe/Madrid",
	...over,
});

const seed = () =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), MINE), settings()),
	);

const create = (data: Record<string, unknown>) => setDoc(doc(db(), MINE), data);

describe("notificationSettings: owner", () => {
	test("creates, reads, updates and deletes their own", async () => {
		await assertSucceeds(create(settings()));
		await assertSucceeds(getDoc(doc(db(), MINE)));
		await assertSucceeds(
			updateDoc(doc(db(), MINE), {
				expiring: true,
				updatedAt: serverTimestamp(),
			}),
		);
		await assertSucceeds(deleteDoc(doc(db(), MINE)));
	});

	test.each([60, 180, 1440, 2880, 4320, 10080])("lead time %i", async (min) => {
		await assertSucceeds(
			create(settings({ expiringLeadMin: min, startingLeadMin: min })),
		);
	});

	test("may delete without a verified email", async () => {
		await seed();
		await assertSucceeds(deleteDoc(doc(db(ME, false), MINE)));
	});
});

describe("notificationSettings: anyone else", () => {
	test.each([
		["another user", () => db(OTHER)],
		["the unverified owner", () => db(ME, false)],
		["an anonymous caller", anonymous],
	])("%s cannot create, read or update", async (_, who) => {
		await assertFails(setDoc(doc(who(), MINE), settings()));
		await seed();
		await assertFails(getDoc(doc(who(), MINE)));
		await assertFails(setDoc(doc(who(), MINE), settings()));
	});

	test.each([
		["another user", () => db(OTHER)],
		["an anonymous caller", anonymous],
	])("%s cannot delete", async (_, who) => {
		await seed();
		await assertFails(deleteDoc(doc(who(), MINE)));
	});

	test("nobody can list, not even the owner", async () => {
		await seed();
		await assertFails(getDocs(collection(db(), "notificationSettings")));
	});
});

describe("notificationSettings: shape", () => {
	const invalid: [string, Record<string, unknown>][] = [
		["an extra field", { extra: 1 }],
		["invitations not a bool", { invitations: "yes" }],
		["expiring not a bool", { expiring: 1 }],
		["starting not a bool", { starting: null }],
		["expiringLeadMin outside the list", { expiringLeadMin: 61 }],
		["startingLeadMin outside the list", { startingLeadMin: 0 }],
		["expiringLeadMin as a float", { expiringLeadMin: 60.5 }],
		["startingLeadMin as a string", { startingLeadMin: "60" }],
		["consentVersion not an int", { consentVersion: "1" }],
		["a negative consentVersion", { consentVersion: -1 }],
		["a client clock", { updatedAt: Timestamp.fromMillis(0) }],
	];

	test.each(invalid)("create rejects %s", async (_, over) => {
		await assertFails(create(settings(over)));
	});

	test.each(invalid)("update rejects %s", async (_, over) => {
		await seed();
		await assertFails(create(settings(over)));
	});

	test.each(Object.keys(settings()))("rejects a missing %s", async (field) => {
		const data: Record<string, unknown> = settings();
		delete data[field];
		await assertFails(create(data));
	});
});

describe("notificationSettings: timeZone", () => {
	test.each([
		"UTC",
		"Europe/Madrid",
		"America/Argentina/Buenos_Aires",
		"Etc/GMT+2",
	])("accepts valid IANA timeZone %s", async (timeZone) => {
		await expect(
			assertSucceeds(create(settings({ timeZone }))),
		).resolves.toBeUndefined();
	});

	test("removes timeZone on update only while consentVersion is 0", async () => {
		await seed();
		const update = (data: Record<string, unknown>) =>
			updateDoc(doc(db(), MINE), { ...data, updatedAt: serverTimestamp() });
		await expect(
			assertSucceeds(update({ timeZone: "America/Santiago" })),
		).resolves.toBeUndefined();
		await expect(
			assertFails(update({ timeZone: deleteField() })),
		).resolves.toBeDefined();
		await expect(
			assertSucceeds(update({ consentVersion: 0, timeZone: deleteField() })),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(update({ timeZone: "Europe/Madrid" })),
		).resolves.toBeUndefined();
	});

	test("rejects accepted settings without timeZone", async () => {
		const data: Record<string, unknown> = settings();
		delete data["timeZone"];
		await expect(assertFails(create(data))).resolves.toBeDefined();
		await expect(
			assertSucceeds(create({ ...data, consentVersion: 0 })),
		).resolves.toBeUndefined();
		await expect(
			assertFails(
				updateDoc(doc(db(), MINE), {
					consentVersion: 1,
					updatedAt: serverTimestamp(),
				}),
			),
		).resolves.toBeDefined();
	});

	test.each([
		["empty string", ""],
		["number", 123],
		["null", null],
		["boolean", true],
		["oversized string", `Europe/${"a".repeat(200)}`],
	])("create rejects %s as timeZone", async (_, timeZone) => {
		await expect(
			assertFails(create(settings({ timeZone }))),
		).resolves.toBeDefined();
	});

	test.each([
		["empty string", ""],
		["number", 123],
		["null", null],
		["boolean", true],
		["oversized string", `Europe/${"a".repeat(200)}`],
	])("update rejects %s as timeZone", async (_, timeZone) => {
		await seed();
		await expect(
			assertFails(
				updateDoc(doc(db(), MINE), {
					timeZone,
					updatedAt: serverTimestamp(),
				}),
			),
		).resolves.toBeDefined();
	});
});
