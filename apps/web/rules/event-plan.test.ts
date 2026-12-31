import { readFileSync } from "node:fs";
import {
	assertFails,
	assertSucceeds,
	type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
	type CollectionReference,
	collection,
	deleteField,
	doc,
	getDoc,
	Timestamp,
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

// HU-921 / ADR 0032: Firestore rules for event kind, plannedAt and
// plannedDurationMin. Optional (in hasOnly, never in hasAll), validated
// against the event period and forbidden on multiDay events.

const OWNER = "owner-uid";
const EDITOR = "editor-uid";
const VIEWER = "viewer-uid";
const STRANGER = "stranger-uid";

const SEC_MS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const ALL_DAY_START = new Date("2026-07-07T00:00:00.000Z");
const ALL_DAY_END = new Date("2026-07-10T00:00:00.000Z");
const TIMED_START = new Date("2026-07-07T10:00:00.000Z");
const TIMED_END = new Date("2026-07-10T20:00:00.000Z");

const ts = (iso: string) => Timestamp.fromDate(new Date(iso));
const shift = (base: Date, deltaMs: number) =>
	Timestamp.fromDate(new Date(base.getTime() + deltaMs));

let env: RulesTestEnvironment;

async function addEvent(
	events: CollectionReference,
	data: Record<string, unknown>,
) {
	const db = events.firestore;
	const quota = doc(db, "userQuotas", String(data["userId"]));
	const before = await getDoc(quota).then(
		(snap) => Number(snap.data()?.["events"] ?? 0),
		() => 0,
	);
	const ref = doc(events);
	const batch = writeBatch(db);
	batch.set(ref, data);
	batch.set(quota, { events: before + 1, lastEventId: ref.id });
	await batch.commit();
	return ref;
}

const anEvent = (
	userId: string,
	extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
	title: "Circo de invierno",
	description: "Window event",
	location: "Madrid",
	userId,
	startDate: null,
	endDate: null,
	imageUrl: "",
	memberIds: [userId],
	roles: {},
	...extra,
});

const sharedEvent = (extra: Record<string, unknown> = {}) =>
	anEvent(OWNER, {
		memberIds: [OWNER, VIEWER, EDITOR],
		roles: { [VIEWER]: "viewer", [EDITOR]: "editor" },
		...extra,
	});

const allDayPeriod = (extra: Record<string, unknown> = {}) =>
	anEvent(OWNER, {
		startDate: Timestamp.fromDate(ALL_DAY_START),
		endDate: Timestamp.fromDate(ALL_DAY_END),
		allDay: true,
		kind: "window",
		...extra,
	});

const timedPeriod = (extra: Record<string, unknown> = {}) =>
	anEvent(OWNER, {
		startDate: Timestamp.fromDate(TIMED_START),
		endDate: Timestamp.fromDate(TIMED_END),
		allDay: false,
		kind: "window",
		...extra,
	});

const as = (uid: string) =>
	env.authenticatedContext(uid, { email_verified: true }).firestore();

const seedEvent = (id: string, data: Record<string, unknown>) =>
	env.withSecurityRulesDisabled((ctx) =>
		setDoc(doc(ctx.firestore(), `events/${id}`), data),
	);

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: "demo-planu-event-plan-test",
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

describe("kind is optional and restricted to multiDay or window (HU-921)", () => {
	test("accepts creating an event without kind, plannedAt or plannedDurationMin", async () => {
		await expect(
			assertSucceeds(addEvent(collection(as(OWNER), "events"), anEvent(OWNER))),
		).resolves.toBeDefined();
	});

	test.each(["window", "multiDay"] as const)(
		"accepts kind %j on create",
		async (kind) => {
			await expect(
				assertSucceeds(
					addEvent(collection(as(OWNER), "events"), anEvent(OWNER, { kind })),
				),
			).resolves.toBeDefined();
		},
	);

	test.each<[string, unknown]>([
		["empty string", ""],
		["unknown string", "single"],
		["uppercase WINDOW", "WINDOW"],
		["uppercase MULTIDAY", "MULTIDAY"],
		["null", null],
		["number", 42],
		["boolean", true],
		["map", { value: "window" }],
	])("rejects invalid kind (%s) on create", async (_, kind) => {
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), anEvent(OWNER, { kind })),
			),
		).resolves.toBeDefined();
	});

	test("owner can set, change and clear kind on update, but not write an invalid value", async () => {
		await seedEvent("e1", anEvent(OWNER));

		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), { kind: "window" }),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), { kind: "multiDay" }),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), { kind: deleteField() }),
			),
		).resolves.toBeUndefined();
		await expect(
			assertFails(updateDoc(doc(as(OWNER), "events/e1"), { kind: "single" })),
		).resolves.toBeDefined();
		await expect(
			assertFails(updateDoc(doc(as(OWNER), "events/e1"), { kind: null })),
		).resolves.toBeDefined();
	});
});

describe("plannedDurationMin is optional and an integer in 15..1440 (HU-921)", () => {
	const withDuration = (plannedDurationMin: unknown) =>
		allDayPeriod({
			plannedAt: ts("2026-07-08T18:00:00.000Z"),
			plannedDurationMin,
		});

	test.each([15, 120, 1440])(
		"accepts plannedDurationMin %i on create",
		async (minutes) => {
			await expect(
				assertSucceeds(
					addEvent(collection(as(OWNER), "events"), withDuration(minutes)),
				),
			).resolves.toBeDefined();
		},
	);

	test.each<[string, unknown]>([
		["below minimum (14)", 14],
		["above maximum (1441)", 1441],
		["zero", 0],
		["negative", -15],
		["float", 90.5],
		["string", "120"],
		["boolean", true],
		["null", null],
	])(
		"rejects invalid plannedDurationMin (%s) on create",
		async (_, minutes) => {
			await expect(
				assertFails(
					addEvent(collection(as(OWNER), "events"), withDuration(minutes)),
				),
			).resolves.toBeDefined();
		},
	);

	test("owner can update and clear plannedDurationMin, rejecting out-of-range values", async () => {
		await seedEvent("e1", withDuration(120));

		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedDurationMin: 45 }),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), {
					plannedDurationMin: deleteField(),
				}),
			),
		).resolves.toBeUndefined();
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedDurationMin: 14 }),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedDurationMin: 1441 }),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedDurationMin: 60.5 }),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedDurationMin: null }),
			),
		).resolves.toBeDefined();
	});
});

describe("plannedAt type, nullability and period requirement (HU-921)", () => {
	test("accepts plannedAt null on create and clearing it on update", async () => {
		await expect(
			assertSucceeds(
				addEvent(
					collection(as(OWNER), "events"),
					allDayPeriod({ plannedAt: null }),
				),
			),
		).resolves.toBeDefined();

		await seedEvent(
			"e1",
			allDayPeriod({ plannedAt: ts("2026-07-08T18:00:00.000Z") }),
		);
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e1"), { plannedAt: null }),
			),
		).resolves.toBeUndefined();

		await seedEvent(
			"e2",
			allDayPeriod({ plannedAt: ts("2026-07-08T18:00:00.000Z") }),
		);
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/e2"), { plannedAt: deleteField() }),
			),
		).resolves.toBeUndefined();
	});

	test.each<[string, unknown]>([
		["ISO string", "2026-07-08T18:00:00.000Z"],
		["epoch milliseconds", Date.UTC(2026, 6, 8, 18, 0)],
		["boolean", true],
		["map", { seconds: 1783533600 }],
	])("rejects non-timestamp plannedAt (%s)", async (_, plannedAt) => {
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), allDayPeriod({ plannedAt })),
			),
		).resolves.toBeDefined();
	});

	test("rejects plannedAt when the event has no complete period", async () => {
		const plan = ts("2026-07-08T18:00:00.000Z");

		// Neither startDate nor endDate (both null).
		await expect(
			assertFails(
				addEvent(
					collection(as(OWNER), "events"),
					anEvent(OWNER, { kind: "window", plannedAt: plan }),
				),
			),
		).resolves.toBeDefined();

		// Only endDate (deadline-only event).
		await expect(
			assertFails(
				addEvent(
					collection(as(OWNER), "events"),
					anEvent(OWNER, {
						kind: "window",
						endDate: Timestamp.fromDate(ALL_DAY_END),
						plannedAt: plan,
					}),
				),
			),
		).resolves.toBeDefined();

		// Missing startDate and endDate keys altogether.
		const {
			startDate: _startDate,
			endDate: _endDate,
			...withoutDates
		} = anEvent(OWNER, { kind: "window", plannedAt: plan });
		await expect(
			assertFails(addEvent(collection(as(OWNER), "events"), withoutDates)),
		).resolves.toBeDefined();
	});

	test("accepts plannedAt when kind is omitted (defaults to window)", async () => {
		const { kind: _kind, ...withoutKind } = timedPeriod({
			plannedAt: ts("2026-07-08T15:00:00.000Z"),
		});
		await expect(
			assertSucceeds(addEvent(collection(as(OWNER), "events"), withoutKind)),
		).resolves.toBeDefined();
	});
});

describe("plannedAt is forbidden on multiDay events (HU-921)", () => {
	test("rejects creating a multiDay event with a non-null plannedAt", async () => {
		await expect(
			assertFails(
				addEvent(
					collection(as(OWNER), "events"),
					allDayPeriod({
						kind: "multiDay",
						plannedAt: ts("2026-07-08T18:00:00.000Z"),
					}),
				),
			),
		).resolves.toBeDefined();

		await expect(
			assertFails(
				addEvent(
					collection(as(OWNER), "events"),
					timedPeriod({
						kind: "multiDay",
						plannedAt: ts("2026-07-08T18:00:00.000Z"),
					}),
				),
			),
		).resolves.toBeDefined();
	});

	test("accepts creating a multiDay event with plannedAt omitted or null", async () => {
		await expect(
			assertSucceeds(
				addEvent(
					collection(as(OWNER), "events"),
					allDayPeriod({ kind: "multiDay" }),
				),
			),
		).resolves.toBeDefined();

		await expect(
			assertSucceeds(
				addEvent(
					collection(as(OWNER), "events"),
					allDayPeriod({ kind: "multiDay", plannedAt: null }),
				),
			),
		).resolves.toBeDefined();
	});

	test("rejects adding plannedAt to an existing multiDay event", async () => {
		await seedEvent("multi", allDayPeriod({ kind: "multiDay" }));

		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/multi"), {
					plannedAt: ts("2026-07-08T18:00:00.000Z"),
				}),
			),
		).resolves.toBeDefined();
	});

	test("rejects switching a planned event to multiDay unless plannedAt is cleared", async () => {
		await seedEvent(
			"planned-a",
			allDayPeriod({ plannedAt: ts("2026-07-08T18:00:00.000Z") }),
		);
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/planned-a"), { kind: "multiDay" }),
			),
		).resolves.toBeDefined();

		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/planned-a"), {
					kind: "multiDay",
					plannedAt: null,
				}),
			),
		).resolves.toBeUndefined();

		await seedEvent(
			"planned-b",
			allDayPeriod({ plannedAt: ts("2026-07-08T18:00:00.000Z") }),
		);
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/planned-b"), {
					kind: "multiDay",
					plannedAt: deleteField(),
				}),
			),
		).resolves.toBeUndefined();
	});
});

describe("plannedAt bounds for allDay events: startDate - 1d .. endDate + 2d (HU-921)", () => {
	test.each<[string, Timestamp]>([
		["exact startDate - 1d", shift(ALL_DAY_START, -DAY_MS)],
		["exact startDate", Timestamp.fromDate(ALL_DAY_START)],
		["middle of the period", ts("2026-07-08T18:00:00.000Z")],
		["exact endDate", Timestamp.fromDate(ALL_DAY_END)],
		["evening of the last day", ts("2026-07-10T23:00:00.000Z")],
		["exact endDate + 2d", shift(ALL_DAY_END, 2 * DAY_MS)],
	])("accepts plannedAt at %s when allDay is true", async (_, plannedAt) => {
		await expect(
			assertSucceeds(
				addEvent(collection(as(OWNER), "events"), allDayPeriod({ plannedAt })),
			),
		).resolves.toBeDefined();
	});

	test.each<[string, Timestamp]>([
		["1s before startDate - 1d", shift(ALL_DAY_START, -DAY_MS - SEC_MS)],
		["1s after endDate + 2d", shift(ALL_DAY_END, 2 * DAY_MS + SEC_MS)],
	])("rejects plannedAt at %s when allDay is true", async (_, plannedAt) => {
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), allDayPeriod({ plannedAt })),
			),
		).resolves.toBeDefined();
	});

	test("applies the same -1d..+2d margin when allDay is omitted (legacy default)", async () => {
		const { allDay: _allDay, ...legacyAllDay } = allDayPeriod();

		await expect(
			assertSucceeds(
				addEvent(collection(as(OWNER), "events"), {
					...legacyAllDay,
					plannedAt: shift(ALL_DAY_START, -DAY_MS),
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertSucceeds(
				addEvent(collection(as(OWNER), "events"), {
					...legacyAllDay,
					plannedAt: shift(ALL_DAY_END, 2 * DAY_MS),
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), {
					...legacyAllDay,
					plannedAt: shift(ALL_DAY_START, -DAY_MS - SEC_MS),
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), {
					...legacyAllDay,
					plannedAt: shift(ALL_DAY_END, 2 * DAY_MS + SEC_MS),
				}),
			),
		).resolves.toBeDefined();
	});
});

describe("plannedAt bounds for timed events (allDay: false): exact startDate .. endDate (HU-921)", () => {
	test.each<[string, Timestamp]>([
		["exact startDate", Timestamp.fromDate(TIMED_START)],
		["middle of the period", ts("2026-07-08T15:30:00.000Z")],
		["exact endDate", Timestamp.fromDate(TIMED_END)],
	])("accepts plannedAt at %s when allDay is false", async (_, plannedAt) => {
		await expect(
			assertSucceeds(
				addEvent(collection(as(OWNER), "events"), timedPeriod({ plannedAt })),
			),
		).resolves.toBeDefined();
	});

	test.each<[string, Timestamp]>([
		["1s before startDate", shift(TIMED_START, -SEC_MS)],
		["1s after endDate", shift(TIMED_END, SEC_MS)],
	])("rejects plannedAt at %s when allDay is false", async (_, plannedAt) => {
		await expect(
			assertFails(
				addEvent(collection(as(OWNER), "events"), timedPeriod({ plannedAt })),
			),
		).resolves.toBeDefined();
	});

	test("rejects updates that strand an existing plannedAt outside the period", async () => {
		await seedEvent(
			"all-day-planned",
			allDayPeriod({ plannedAt: ts("2026-07-10T18:00:00.000Z") }),
		);
		// Turning off allDay makes 2026-07-10T18:00Z > endDate (2026-07-10T00:00Z).
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/all-day-planned"), { allDay: false }),
			),
		).resolves.toBeDefined();
		// Moving endDate to 2026-07-08T00:00Z makes plannedAt > endDate + 2d.
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/all-day-planned"), {
					endDate: ts("2026-07-08T00:00:00.000Z"),
				}),
			),
		).resolves.toBeDefined();
		// Moving endDate while clearing plannedAt in the same write is accepted.
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/all-day-planned"), {
					endDate: ts("2026-07-08T00:00:00.000Z"),
					plannedAt: null,
				}),
			),
		).resolves.toBeUndefined();

		await seedEvent(
			"timed-planned",
			timedPeriod({ plannedAt: ts("2026-07-08T12:00:00.000Z") }),
		);
		await expect(
			assertFails(
				updateDoc(doc(as(OWNER), "events/timed-planned"), {
					startDate: ts("2026-07-09T10:00:00.000Z"),
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/timed-planned"), {
					startDate: ts("2026-07-09T10:00:00.000Z"),
					plannedAt: ts("2026-07-09T18:00:00.000Z"),
				}),
			),
		).resolves.toBeUndefined();
	});
});

describe("legacy events stay editable and sharing permissions hold (HU-921)", () => {
	test("old events without kind, plannedAt, plannedDurationMin or allDay remain editable", async () => {
		// Minimal pre-HU-921 event with dates and a shared editor.
		await seedEvent("legacy-dated", {
			title: "Evento antiguo",
			description: "Sin campos de plan",
			location: "Madrid",
			userId: OWNER,
			startDate: Timestamp.fromDate(ALL_DAY_START),
			endDate: Timestamp.fromDate(ALL_DAY_END),
			memberIds: [OWNER, EDITOR, VIEWER],
			roles: { [EDITOR]: "editor", [VIEWER]: "viewer" },
		});
		// Minimal pre-HU-921 event without dates.
		await seedEvent("legacy-dateless", {
			title: "Evento sin fechas",
			description: "",
			location: "",
			userId: OWNER,
			memberIds: [OWNER, EDITOR],
			roles: { [EDITOR]: "editor" },
		});
		// Pre-HU-786 start-only legacy event.
		await seedEvent("legacy-start-only", {
			title: "Evento solo inicio",
			description: "",
			location: "",
			userId: OWNER,
			startDate: Timestamp.fromDate(ALL_DAY_START),
			memberIds: [OWNER],
			roles: {},
		});

		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/legacy-dated"), {
					title: "Editado por dueño",
				}),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(EDITOR), "events/legacy-dated"), {
					location: "Sevilla",
				}),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/legacy-dateless"), {
					title: "Editado sin fechas",
				}),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(EDITOR), "events/legacy-dateless"), {
					description: "Editado por editor",
				}),
			),
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(
				updateDoc(doc(as(OWNER), "events/legacy-start-only"), {
					title: "Editado solo inicio",
				}),
			),
		).resolves.toBeUndefined();
	});

	test("an editor may update plan fields within the rules, while viewers and strangers cannot", async () => {
		await seedEvent(
			"shared-window",
			sharedEvent({
				startDate: Timestamp.fromDate(ALL_DAY_START),
				endDate: Timestamp.fromDate(ALL_DAY_END),
				allDay: true,
			}),
		);

		await expect(
			assertSucceeds(
				updateDoc(doc(as(EDITOR), "events/shared-window"), {
					kind: "window",
					plannedAt: ts("2026-07-08T18:00:00.000Z"),
					plannedDurationMin: 90,
				}),
			),
		).resolves.toBeUndefined();

		// An editor is still bound by the plan validation rules.
		await expect(
			assertFails(
				updateDoc(doc(as(EDITOR), "events/shared-window"), {
					kind: "multiDay",
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(as(EDITOR), "events/shared-window"), {
					plannedDurationMin: 10,
				}),
			),
		).resolves.toBeDefined();

		await expect(
			assertFails(
				updateDoc(doc(as(VIEWER), "events/shared-window"), {
					plannedAt: ts("2026-07-09T18:00:00.000Z"),
				}),
			),
		).resolves.toBeDefined();
		await expect(
			assertFails(
				updateDoc(doc(as(STRANGER), "events/shared-window"), {
					kind: "window",
				}),
			),
		).resolves.toBeDefined();
	});
});
