import { readFileSync } from "node:fs";
import {
	assertSucceeds,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, type Firestore, getDoc } from "firebase/firestore";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";
import type { EventAttendance } from "../src/domain/event-attendance.js";
import { createEventAttendanceAdapter } from "../src/infrastructure/firebase/account-export-adapter.js";
import { initializeTestEnvironment, setDoc } from "./support/stamped-writes.js";

// HU-1323: the app's adapter against the real rules.

const OWNER = "owner-uid";
const VIEWER = "viewer-uid";
const OUTSIDER = "outsider-uid";
const EVENT_ID = "event-1";

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-event-attendance-adapter-test",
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
	await env.withSecurityRulesDisabled(async (context) => {
		await setDoc(doc(context.firestore(), "events", EVENT_ID), {
			userId: OWNER,
			memberIds: [OWNER, VIEWER],
		});
	});
});

const db = (uid: string) =>
	env
		.authenticatedContext(uid, { email_verified: true })
		.firestore() as unknown as Firestore;

const adapter = (firestore: Firestore) =>
	createEventAttendanceAdapter(firestore, () => true);

/** The first answers the listener delivers, or its error. */
const readAnswers = (firestore: Firestore) =>
	new Promise<EventAttendance[]>((resolve, reject) => {
		const stop = adapter(firestore).observe(
			EVENT_ID,
			(answers) => {
				queueMicrotask(() => stop());
				resolve(answers);
			},
			reject,
		);
	});

const stored = async (firestore: Firestore, uid: string) =>
	(
		await getDoc(doc(firestore, "eventAttendance", `${EVENT_ID}_${uid}`))
	).data();

describe("event attendance adapter against the rules (HU-1323)", () => {
	test("a member saves a yes with companions and another member reads it", async () => {
		const viewer = db(VIEWER);
		await adapter(viewer).save(EVENT_ID, VIEWER, { answer: "yes", guests: 5 });

		const answers = await readAnswers(db(OWNER));

		expect(answers).toMatchObject([
			{ userId: VIEWER, answer: "yes", guests: 5 },
		]);
		expect(answers[0]?.updatedAt).toBeInstanceOf(Date);
	});

	test("changing to no drops the companions", async () => {
		const viewer = db(VIEWER);
		await adapter(viewer).save(EVENT_ID, VIEWER, { answer: "yes", guests: 2 });

		await adapter(viewer).save(EVENT_ID, VIEWER, { answer: "no" });

		const data = await stored(viewer, VIEWER);
		expect(data).toMatchObject({ answer: "no" });
		expect(data).not.toHaveProperty("guests");
	});

	test("a member removes their own answer", async () => {
		const viewer = db(VIEWER);
		await adapter(viewer).save(EVENT_ID, VIEWER, { answer: "yes" });

		await assertSucceeds(adapter(viewer).delete(EVENT_ID, VIEWER));

		expect(await stored(viewer, VIEWER)).toBeUndefined();
	});

	test("a refused write reaches the caller", async () => {
		await expect(
			adapter(db(OUTSIDER)).save(EVENT_ID, OUTSIDER, { answer: "yes" }),
		).rejects.toMatchObject({ code: "permission-denied" });
	});

	test("a refused read reaches onError", async () => {
		await expect(readAnswers(db(OUTSIDER))).rejects.toMatchObject({
			code: "permission-denied",
		});
	});
});
