import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	collection,
	deleteDoc,
	deleteField,
	doc,
	getDoc,
	getDocs,
	query,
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
import {
	initializeTestEnvironment,
	setDoc,
	updateDoc,
	writeBatch,
} from "./support/stamped-writes.js";

// HU-1014: per-member event reminders, stored outside the event document.

const OWNER = "owner-uid";
const VIEWER = "viewer-uid";
const EDITOR = "editor-uid";
const OUTSIDER = "outsider-uid";

const EVENT_ID = "event-1";
const OTHER_EVENT_ID = "event-2";
const MISSING_EVENT_ID = "missing-event";

const reminderPath = (eventId: string, uid: string) =>
	`eventReminders/${eventId}_${uid}`;

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-event-reminders-test",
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

const db = (uid: string, verified = true) =>
	env.authenticatedContext(uid, { email_verified: verified }).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

const sharedEvent = (
	owner = OWNER,
	members: string[] = [OWNER, VIEWER, EDITOR],
) => ({
	title: "Festival",
	description: "Music weekend",
	location: "Madrid",
	userId: owner,
	startDate: null,
	endDate: null,
	imageUrl: "",
	memberIds: members,
	roles: Object.fromEntries(
		members
			.filter((uid) => uid !== owner)
			.map((uid) => [uid, uid === EDITOR ? "editor" : "viewer"]),
	),
});

const reminderDoc = (over: Record<string, unknown> = {}) => ({
	eventId: EVENT_ID,
	userId: VIEWER,
	notify: true,
	notifyLeadMin: 1440,
	...over,
});

const seedEvents = () =>
	env.withSecurityRulesDisabled(async (ctx) => {
		const adminDb = ctx.firestore();
		await setDoc(doc(adminDb, "events", EVENT_ID), sharedEvent());
		await setDoc(
			doc(adminDb, "events", OTHER_EVENT_ID),
			sharedEvent(OWNER, [OWNER]),
		);
	});

const seedReminder = (
	eventId = EVENT_ID,
	uid = VIEWER,
	over: Record<string, unknown> = {},
) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(
			doc(ctx.firestore(), reminderPath(eventId, uid)),
			reminderDoc({ eventId, userId: uid, ...over }),
		),
	);

describe("eventReminders: member access", () => {
	beforeEach(seedEvents);

	test.each([
		["owner", OWNER],
		["viewer", VIEWER],
		["editor", EDITOR],
	])(
		"%s creates, reads, updates and deletes their own reminder",
		async (_, uid) => {
			const caller = db(uid);
			const ref = doc(caller, reminderPath(EVENT_ID, uid));

			await expect(
				assertSucceeds(setDoc(ref, reminderDoc({ userId: uid }))),
			).resolves.toBeUndefined();

			const snap = await assertSucceeds(getDoc(ref));
			expect(snap.exists()).toBe(true);
			expect(snap.data()?.["notify"]).toBe(true);

			await expect(
				assertSucceeds(updateDoc(ref, { notify: false, notifyLeadMin: 60 })),
			).resolves.toBeUndefined();

			await expect(assertSucceeds(deleteDoc(ref))).resolves.toBeUndefined();
		},
	);

	test("accepts omitting notifyLeadMin on create and removing it on update", async () => {
		const caller = db(VIEWER);
		const ref = doc(caller, reminderPath(EVENT_ID, VIEWER));

		await expect(
			assertSucceeds(
				setDoc(ref, { eventId: EVENT_ID, userId: VIEWER, notify: true }),
			),
		).resolves.toBeUndefined();

		await expect(
			assertSucceeds(updateDoc(ref, { notifyLeadMin: 180 })),
		).resolves.toBeUndefined();

		await expect(
			assertSucceeds(updateDoc(ref, { notifyLeadMin: deleteField() })),
		).resolves.toBeUndefined();
	});

	test.each([60, 180, 1440, 2880, 4320, 10080])(
		"accepts lead time %i",
		async (notifyLeadMin) => {
			await expect(
				assertSucceeds(
					setDoc(
						doc(db(VIEWER), reminderPath(EVENT_ID, VIEWER)),
						reminderDoc({ notifyLeadMin }),
					),
				),
			).resolves.toBeUndefined();
		},
	);
});

describe("eventReminders: isolation and membership", () => {
	beforeEach(seedEvents);

	test.each([
		["the event owner", OWNER],
		["an editor member", EDITOR],
		["an outsider", OUTSIDER],
	])(
		"%s cannot create, read, update or delete another user's reminder",
		async (_, actor) => {
			const caller = db(actor);
			const ref = doc(caller, reminderPath(EVENT_ID, VIEWER));

			await expect(
				assertFails(setDoc(ref, reminderDoc({ userId: VIEWER }))),
			).resolves.toBeDefined();

			await seedReminder(EVENT_ID, VIEWER);

			await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
			await expect(
				assertFails(updateDoc(ref, { notify: false })),
			).resolves.toBeDefined();
			await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
		},
	);

	test("a non-member cannot create, read, update or delete their own reminder for an event they do not belong to", async () => {
		const caller = db(OUTSIDER);
		const ref = doc(caller, reminderPath(EVENT_ID, OUTSIDER));

		await expect(
			assertFails(setDoc(ref, reminderDoc({ userId: OUTSIDER }))),
		).resolves.toBeDefined();

		await seedReminder(EVENT_ID, OUTSIDER);

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { notify: false })),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("a member cannot create a reminder for a different event they are not in", async () => {
		const caller = db(VIEWER);
		const ref = doc(caller, reminderPath(OTHER_EVENT_ID, VIEWER));

		await expect(
			assertFails(
				setDoc(ref, reminderDoc({ eventId: OTHER_EVENT_ID, userId: VIEWER })),
			),
		).resolves.toBeDefined();
	});

	test("a former member loses read and write access to their reminder", async () => {
		await seedReminder(EVENT_ID, VIEWER);
		await env.withSecurityRulesDisabled((ctx) =>
			updateDoc(doc(ctx.firestore(), "events", EVENT_ID), {
				memberIds: [OWNER, EDITOR],
				roles: { [EDITOR]: "editor" },
			}),
		);

		const caller = db(VIEWER);
		const ref = doc(caller, reminderPath(EVENT_ID, VIEWER));

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { notify: false })),
		).resolves.toBeDefined();
		await expect(
			assertFails(setDoc(ref, reminderDoc({ userId: VIEWER }))),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("cannot create a reminder for a missing event", async () => {
		const ref = doc(db(VIEWER), reminderPath(MISSING_EVENT_ID, VIEWER));

		await expect(
			assertFails(
				setDoc(ref, reminderDoc({ eventId: MISSING_EVENT_ID, userId: VIEWER })),
			),
		).resolves.toBeDefined();
	});

	test("an unverified member cannot create, read or update their reminder", async () => {
		const unverified = db(VIEWER, false);
		const ref = doc(unverified, reminderPath(EVENT_ID, VIEWER));

		await expect(
			assertFails(setDoc(ref, reminderDoc({ userId: VIEWER }))),
		).resolves.toBeDefined();

		await seedReminder(EVENT_ID, VIEWER);

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { notify: false })),
		).resolves.toBeDefined();
	});

	test("an unauthenticated caller cannot read, list or write reminders", async () => {
		const anon = anonymous();
		const ref = doc(anon, reminderPath(EVENT_ID, VIEWER));

		await expect(
			assertFails(setDoc(ref, reminderDoc())),
		).resolves.toBeDefined();

		await seedReminder(EVENT_ID, VIEWER);

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(collection(anon, "eventReminders"))),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { notify: false })),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("nobody can list eventReminders unfiltered or query another user's reminders", async () => {
		await seedReminder(EVENT_ID, VIEWER);
		const owner = db(OWNER);

		await expect(
			assertFails(getDocs(collection(owner, "eventReminders"))),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				getDocs(
					query(
						collection(owner, "eventReminders"),
						where("userId", "==", VIEWER),
					),
				),
			),
		).resolves.toBeDefined();
	});
});

describe("eventReminders: shape and id binding", () => {
	beforeEach(seedEvents);

	test("rejects mismatched document ids", async () => {
		const viewer = db(VIEWER);

		await expect(
			assertFails(
				setDoc(
					doc(viewer, reminderPath(OTHER_EVENT_ID, VIEWER)),
					reminderDoc({ eventId: EVENT_ID, userId: VIEWER }),
				),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				setDoc(
					doc(viewer, reminderPath(EVENT_ID, EDITOR)),
					reminderDoc({ eventId: EVENT_ID, userId: VIEWER }),
				),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				setDoc(doc(viewer, "eventReminders/arbitrary-id"), reminderDoc()),
			),
		).resolves.toBeDefined();
	});

	test("rejects writing with another user's userId", async () => {
		await expect(
			assertFails(
				setDoc(
					doc(db(OWNER), reminderPath(EVENT_ID, OWNER)),
					reminderDoc({ userId: VIEWER }),
				),
			),
		).resolves.toBeDefined();
	});

	const invalid: [string, Record<string, unknown>][] = [
		["an extra field", { extra: 1 }],
		["notify not a bool", { notify: "true" }],
		["notify as a number", { notify: 1 }],
		["notify as null", { notify: null }],
		["notifyLeadMin outside the list", { notifyLeadMin: 90 }],
		["notifyLeadMin as zero", { notifyLeadMin: 0 }],
		["notifyLeadMin as a float", { notifyLeadMin: 60.5 }],
		["notifyLeadMin as a string", { notifyLeadMin: "60" }],
		["notifyLeadMin as null", { notifyLeadMin: null }],
	];

	test.each(invalid)("create rejects %s", async (_, over) => {
		await expect(
			assertFails(
				setDoc(
					doc(db(VIEWER), reminderPath(EVENT_ID, VIEWER)),
					reminderDoc(over),
				),
			),
		).resolves.toBeDefined();
	});

	test.each(invalid)("update rejects %s", async (_, over) => {
		await seedReminder(EVENT_ID, VIEWER);
		await expect(
			assertFails(
				setDoc(
					doc(db(VIEWER), reminderPath(EVENT_ID, VIEWER)),
					reminderDoc(over),
				),
			),
		).resolves.toBeDefined();
	});

	test.each(["eventId", "userId", "notify"])(
		"create rejects a missing %s",
		async (field) => {
			const data: Record<string, unknown> = reminderDoc();
			delete data[field];
			await expect(
				assertFails(
					setDoc(doc(db(VIEWER), reminderPath(EVENT_ID, VIEWER)), data),
				),
			).resolves.toBeDefined();
		},
	);

	test("update rejects changing eventId or userId", async () => {
		await seedReminder(EVENT_ID, VIEWER);
		const ref = doc(db(VIEWER), reminderPath(EVENT_ID, VIEWER));

		await expect(
			assertFails(updateDoc(ref, { eventId: OTHER_EVENT_ID })),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { userId: OWNER })),
		).resolves.toBeDefined();
	});

	test("event document itself still rejects notify and notifyLeadMin fields", async () => {
		const owner = db(OWNER);
		const newEventRef = doc(owner, "events", "event-with-notify");
		const batch = writeBatch(owner);
		batch.set(newEventRef, { ...sharedEvent(OWNER, [OWNER]), notify: true });
		batch.set(doc(owner, "userQuotas", OWNER), {
			events: 1,
			lastEventId: "event-with-notify",
		});

		await expect(assertFails(batch.commit())).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(owner, "events", EVENT_ID), { notifyLeadMin: 1440 }),
			),
		).resolves.toBeDefined();
	});
});

describe("scheduledSends: closed to clients", () => {
	const SEND_PATH = "scheduledSends/send-1";

	const seedSend = () =>
		env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), SEND_PATH), {
				eventId: EVENT_ID,
				userId: OWNER,
			}),
		);

	test.each([
		["a verified user", () => db(OWNER)],
		[
			"an admin claim user",
			() =>
				env
					.authenticatedContext(OWNER, { email_verified: true, admin: true })
					.firestore(),
		],
		["an unauthenticated caller", anonymous],
	])("%s cannot read, list, create, update or delete sends", async (_, who) => {
		await seedSend();
		const caller = who();
		const ref = doc(caller, SEND_PATH);

		await expect(assertFails(getDoc(ref))).resolves.toBeDefined();
		await expect(
			assertFails(getDocs(collection(caller, "scheduledSends"))),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				setDoc(doc(caller, "scheduledSends/send-2"), {
					eventId: EVENT_ID,
					userId: OWNER,
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(ref, { userId: VIEWER })),
		).resolves.toBeDefined();
		await expect(assertFails(deleteDoc(ref))).resolves.toBeDefined();
	});

	test("the admin SDK path (rules disabled) can write sends", async () => {
		await expect(assertSucceeds(seedSend())).resolves.toBeUndefined();
	});
});
