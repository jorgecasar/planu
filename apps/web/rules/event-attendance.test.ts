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

// HU-1321: each member's answer to a plan, readable by the plan's members.

const OWNER = "owner-uid";
const VIEWER = "viewer-uid";
const EDITOR = "editor-uid";
const OUTSIDER = "outsider-uid";

const EVENT_ID = "event-1";
const OTHER_EVENT_ID = "event-2";
const MISSING_EVENT_ID = "missing-event";

const answerPath = (eventId: string, uid: string) =>
	`eventAttendance/${eventId}_${uid}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-event-attendance-test",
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

const db = (uid: string, verified = true) =>
	env.authenticatedContext(uid, { email_verified: verified }).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

const sharedEvent = (members: string[]) => ({
	title: "Festival",
	description: "Music weekend",
	location: "Madrid",
	userId: OWNER,
	memberIds: members,
	roles: Object.fromEntries(
		members
			.filter((uid) => uid !== OWNER)
			.map((uid) => [uid, uid === EDITOR ? "editor" : "viewer"]),
	),
});

const answerDoc = (over: Record<string, unknown> = {}) => ({
	eventId: EVENT_ID,
	userId: VIEWER,
	answer: "yes",
	updatedAt: serverTimestamp(),
	...over,
});

const seedAnswer = (eventId = EVENT_ID, uid = VIEWER) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(
			doc(ctx.firestore(), answerPath(eventId, uid)),
			answerDoc({ eventId, userId: uid }),
		),
	);

const answersOf = (uid: string, eventId = EVENT_ID, verified = true) =>
	query(
		collection(db(uid, verified), "eventAttendance"),
		where("eventId", "==", eventId),
	);

beforeEach(async () => {
	await env.clearFirestore();
	await env.withSecurityRulesDisabled(async (ctx) => {
		const adminDb = ctx.firestore();
		await setDoc(
			doc(adminDb, "events", EVENT_ID),
			sharedEvent([OWNER, VIEWER, EDITOR]),
		);
		await setDoc(doc(adminDb, "events", OTHER_EVENT_ID), sharedEvent([OWNER]));
	});
});

describe("eventAttendance: denied", () => {
	test.each([
		["the event owner", OWNER],
		["an editor member", EDITOR],
		["an outsider", OUTSIDER],
	])("%s cannot write another user's answer", async (_, actor) => {
		const ref = doc(db(actor), answerPath(EVENT_ID, VIEWER));

		await expect(assertFails(setDoc(ref, answerDoc()))).resolves.toBeDefined();
		await seedAnswer();
		await expect(
			assertFails(
				updateDoc(ref, { answer: "no", updatedAt: serverTimestamp() }),
			),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("a non-member cannot read, query or write any answer", async () => {
		await seedAnswer();
		await seedAnswer(EVENT_ID, OUTSIDER);
		const caller = db(OUTSIDER);
		const own = doc(caller, answerPath(EVENT_ID, OUTSIDER));

		await expect(
			assertFails(getDoc(doc(caller, answerPath(EVENT_ID, VIEWER)))),
		).resolves.toBeDefined();
		await expect(assertFails(getDoc(own))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(answersOf(OUTSIDER))),
		).resolves.toBeDefined();
		await expect(
			assertFails(setDoc(own, answerDoc({ userId: OUTSIDER }))),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(own))).resolves.toBeDefined();
	});

	test("a former member loses access to their answer and the plan's", async () => {
		await seedAnswer();
		await env.withSecurityRulesDisabled((ctx) =>
			updateDoc(doc(ctx.firestore(), "events", EVENT_ID), {
				memberIds: [OWNER, EDITOR],
				roles: { [EDITOR]: "editor" },
			}),
		);
		const ref = doc(db(VIEWER), answerPath(EVENT_ID, VIEWER));

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(answersOf(VIEWER))),
		).resolves.toBeDefined();
		await expect(assertFails(setDoc(ref, answerDoc()))).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("an anonymous or unverified caller cannot read, query or write", async () => {
		await seedAnswer();
		const anon = anonymous();

		for (const caller of [anon, db(VIEWER, false)]) {
			const ref = doc(caller, answerPath(EVENT_ID, VIEWER));
			await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
			await expect(
				assertFails(setDoc(ref, answerDoc())),
			).resolves.toBeDefined();
		}
		await expect(
			assertFails(getDocs(collection(anon, "eventAttendance"))),
		).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(answersOf(VIEWER, EVENT_ID, false))),
		).resolves.toBeDefined();
	});

	test("a member cannot list beyond the plans they belong to", async () => {
		await seedAnswer();
		await seedAnswer(OTHER_EVENT_ID, OWNER);
		const answers = collection(db(VIEWER), "eventAttendance");

		await expect(assertFails(getDocs(answers))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(query(answers, where("userId", "==", OWNER)))),
		).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(answersOf(VIEWER, OTHER_EVENT_ID))),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				getDocs(
					query(answers, where("eventId", "in", [EVENT_ID, OTHER_EVENT_ID])),
				),
			),
		).resolves.toBeDefined();
	});

	test("a member cannot probe for missing documents under another id", async () => {
		// Same length and prefix as their own id, but ending in another uid.
		const probe = answerPath(EVENT_ID, "z".repeat(VIEWER.length));

		await expect(
			assertFails(getDoc(doc(db(VIEWER), probe))),
		).resolves.toBeDefined();
	});

	test.each([
		["another plan they are not in", OTHER_EVENT_ID],
		["a missing plan", MISSING_EVENT_ID],
	])("a member cannot answer %s", async (_, eventId) => {
		const ref = doc(db(VIEWER), answerPath(eventId, VIEWER));

		await expect(
			assertFails(setDoc(ref, answerDoc({ eventId }))),
		).resolves.toBeDefined();
	});

	test.each([
		["eventId of another plan", answerPath(EVENT_ID, VIEWER), OTHER_EVENT_ID],
		["another user's id", answerPath(EVENT_ID, EDITOR), EVENT_ID],
		["an arbitrary id", "eventAttendance/arbitrary-id", EVENT_ID],
	])("rejects %s", async (_, path, eventId) => {
		await expect(
			assertFails(setDoc(doc(db(VIEWER), path), answerDoc({ eventId }))),
		).resolves.toBeDefined();
	});

	const invalid: [string, Record<string, unknown>][] = [
		["an extra field", { extra: 1 }],
		["another userId", { userId: OWNER }],
		["an answer outside yes and no", { answer: "maybe" }],
		["a boolean answer", { answer: true }],
		["a null answer", { answer: null }],
		["a client date as updatedAt", { updatedAt: Timestamp.fromMillis(0) }],
		["a string updatedAt", { updatedAt: "2026-01-01" }],
		["no companions written as zero", { guests: 0 }],
		["six companions", { guests: 6 }],
		["negative companions", { guests: -1 }],
		["a fraction of a companion", { guests: 1.5 }],
		["companions as text", { guests: "2" }],
		["null companions", { guests: null }],
		["companions on a no", { answer: "no", guests: 1 }],
	];

	test.each(invalid)("create and update reject %s", async (_, over) => {
		const ref = doc(db(VIEWER), answerPath(EVENT_ID, VIEWER));

		await expect(
			assertFails(setDoc(ref, answerDoc(over))),
		).resolves.toBeDefined();
		await seedAnswer();
		await expect(
			assertFails(setDoc(ref, answerDoc(over))),
		).resolves.toBeDefined();
	});

	test.each(["eventId", "userId", "answer", "updatedAt"])(
		"create rejects a missing %s",
		async (field) => {
			const data: Record<string, unknown> = answerDoc();
			delete data[field];

			await expect(
				assertFails(
					setDoc(doc(db(VIEWER), answerPath(EVENT_ID, VIEWER)), data),
				),
			).resolves.toBeDefined();
		},
	);
});

describe("eventAttendance: allowed", () => {
	test.each([
		["owner", OWNER],
		["viewer", VIEWER],
		["editor", EDITOR],
	])("%s creates, changes and deletes their own answer", async (_, uid) => {
		const ref = doc(db(uid), answerPath(EVENT_ID, uid));

		await expect(assertSucceeds(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertSucceeds(setDoc(ref, answerDoc({ userId: uid }))),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(ref, { answer: "no", updatedAt: serverTimestamp() }),
			),
		).resolves.toBeUndefined();
		await expect(assertSucceeds(deleteDoc(ref))).resolves.toBeUndefined();
	});

	test.each([
		["owner", OWNER],
		["viewer", VIEWER],
		["editor", EDITOR],
	])("%s reads and queries every answer of the plan", async (_, uid) => {
		await seedAnswer();
		await seedAnswer(EVENT_ID, OWNER);

		await expect(
			assertSucceeds(getDoc(doc(db(uid), answerPath(EVENT_ID, VIEWER)))),
		).resolves.toBeDefined();
		const snapshot = await assertSucceeds(getDocs(answersOf(uid)));
		expect(snapshot.size).toBe(2);
	});

	test.each([1, 5])("a yes may bring %i companions", async (guests) => {
		const ref = doc(db(VIEWER), answerPath(EVENT_ID, VIEWER));

		await expect(
			assertSucceeds(setDoc(ref, answerDoc({ guests }))),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(ref, { guests: 3, updatedAt: serverTimestamp() }),
			),
		).resolves.toBeUndefined();
		// Answering no drops the field altogether.
		await expect(
			assertSucceeds(setDoc(ref, answerDoc({ answer: "no" }))),
		).resolves.toBeUndefined();
	});

	test("a member queries a plan with no answers yet", async () => {
		const snapshot = await assertSucceeds(getDocs(answersOf(VIEWER)));
		expect(snapshot.size).toBe(0);
	});
});
