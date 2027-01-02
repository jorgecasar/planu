import { readdirSync, readFileSync } from "node:fs";
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * HU-1048: pending sends are recalculated when a reminder or the event dates
 * change, without repeating what was already sent.
 *
 * Contract of `./schedule-sends.js`:
 *
 * - `nextSend(input)` returns the `scheduledSends` document of one person and
 *   event: `{ eventId, userId, kind, nextSendAt, sent }`, where `sent` lists
 *   the `{ kind, at }` milestones already sent. With nothing left to send,
 *   `kind` and `nextSendAt` are null if there is history; without history the
 *   result is null.
 * - `handleReminderWritten(eventId, userId, deps)` and
 *   `handleEventWritten(eventId, deps)` apply it to `scheduledSends/{eventId}_{uid}`.
 *   `deps` reads raw Firestore data.
 */

// Typed as `string` so the typecheck does not depend on the module existing.
const MODULE_PATH: string = "./schedule-sends.js";
// biome-ignore lint/suspicious/noExplicitAny: the module does not exist yet.
const load = async (): Promise<any> => await import(MODULE_PATH);

const EVENT_ID = "MARKER_EVENT";
const UID = "MARKER_UID_A";
const OTHER_UID = "MARKER_UID_B";

const NOW = new Date("2026-07-01T00:00:00.000Z");
const START = new Date("2026-07-10T16:00:00.000Z");
const END = new Date("2026-07-12T18:00:00.000Z");

/** Milestones of START/END with the default settings below, oldest first. */
const STARTING = {
	kind: "starting",
	at: new Date("2026-07-09T16:00:00.000Z"),
};
const EXPIRING = {
	kind: "expiring",
	at: new Date("2026-07-09T18:00:00.000Z"),
};
const FINAL = { kind: "expiring", at: new Date("2026-07-11T07:00:00.000Z") };

type Milestone = typeof STARTING;

const settings = (overrides = {}) => ({
	invitations: false,
	expiring: true,
	starting: true,
	expiringLeadMin: 4320,
	startingLeadMin: 1440,
	consentVersion: 1,
	updatedAt: NOW,
	timeZone: "Europe/Madrid",
	...overrides,
});

const input = (overrides = {}) => ({
	eventId: EVENT_ID,
	userId: UID,
	reminder: { notify: true },
	event: { startDate: START, endDate: END, allDay: false },
	settings: settings(),
	sent: [] as Milestone[],
	now: NOW,
	...overrides,
});

const send = (
	next: Milestone | null,
	sent: Milestone[] = [],
	userId = UID,
) => ({
	eventId: EVENT_ID,
	userId,
	kind: next?.kind ?? null,
	nextSendAt: next?.at ?? null,
	sent,
});

const AFTER_STARTING = new Date("2026-07-09T17:00:00.000Z");
const MOVED = {
	startDate: new Date("2026-08-10T16:00:00.000Z"),
	endDate: new Date("2026-08-12T18:00:00.000Z"),
	allDay: false,
};
const MOVED_STARTING = {
	kind: "starting",
	at: new Date("2026-08-09T16:00:00.000Z"),
};
const ALL_SENT = [STARTING, EXPIRING, FINAL];

describe("nextSend", () => {
	it.each([
		["the oldest pending milestone", {}, send(STARTING)],
		[
			"the one after a sent milestone",
			{ sent: [STARTING] },
			send(EXPIRING, [STARTING]),
		],
		["no passed instant", { now: AFTER_STARTING }, send(EXPIRING)],
		[
			"only history when all was sent",
			{ sent: ALL_SENT },
			send(null, ALL_SENT),
		],
		["null with nothing pending nor sent", { now: MOVED.endDate }, null],
		[
			"the new date of a moved event",
			{ now: AFTER_STARTING, event: MOVED, sent: [STARTING] },
			send(MOVED_STARTING, [STARTING]),
		],
		[
			"with the reminder's lead over the account's",
			{ reminder: { notify: true, notifyLeadMin: 60 } },
			send({ kind: "starting", at: new Date("2026-07-10T15:00:00.000Z") }),
		],
		[
			"no starting alert when switched off",
			{ settings: settings({ starting: false }) },
			send(EXPIRING),
		],
		[
			"no expiring alert when switched off",
			{ settings: settings({ expiring: false }), sent: [STARTING] },
			send(null, [STARTING]),
		],
		["null with the reminder off", { reminder: { notify: false } }, null],
		[
			"null without consent",
			{ settings: settings({ consentVersion: 0 }) },
			null,
		],
	])("returns %s", async (_name, overrides, expected) => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty("nextSend");
		const { nextSend } = await load();

		expect(nextSend(input(overrides))).toEqual(expected);
	});
});

/** HU-1070: a dated event alerts without a per-event switch. */
describe("nextSend without a reminder", () => {
	const accountLeads = settings({
		startingLeadMin: 60,
		expiringLeadMin: 10080,
	});

	it("schedules every alert with the account lead times", async () => {
		const { nextSend } = await load();
		const sent: Milestone[] = [];
		// One more than expected, so an extra milestone would show up.
		for (let i = 0; i < 4; i++) {
			const result = nextSend(
				input({
					reminder: undefined,
					settings: accountLeads,
					sent: [...sent],
				}),
			);
			if (!result?.kind) break;
			sent.push({ kind: result.kind, at: result.nextSendAt });
		}

		expect(sent).toEqual([
			{ kind: "expiring", at: new Date("2026-07-05T18:00:00.000Z") },
			{ kind: "starting", at: new Date("2026-07-10T15:00:00.000Z") },
			FINAL,
		]);
	});

	it.each([
		[
			"no starting alert when switched off",
			{ settings: settings({ starting: false }) },
			send(EXPIRING),
		],
		[
			"null without consent",
			{ settings: settings({ consentVersion: 0 }) },
			null,
		],
		["null without settings", { settings: undefined }, null],
		["null for an event without dates", { event: { allDay: false } }, null],
	])("returns %s", async (_name, overrides, expected) => {
		const { nextSend } = await load();

		expect(nextSend(input({ reminder: undefined, ...overrides }))).toEqual(
			expected,
		);
	});
});

/** `apps/functions` cannot import the web app: its copy must not drift. */
describe("milestones match apps/web/src/domain/event-reminder.ts", () => {
	const at = (iso: string) => new Date(iso);

	it.each([
		["timed", { startDate: START, endDate: END, allDay: false }, "UTC"],
		[
			"all-day across a DST change",
			{
				startDate: at("2026-10-23T22:00:00.000Z"),
				endDate: at("2026-10-27T23:00:00.000Z"),
				allDay: true,
			},
			"Europe/Madrid",
		],
		[
			"end only, west of UTC",
			{ endDate: at("2026-07-10T04:00:00.000Z"), allDay: true },
			"America/New_York",
		],
		[
			"final reminder too close",
			{ endDate: at("2026-07-10T18:59:00.000Z"), allDay: false },
			"Europe/Madrid",
		],
		["start only", { startDate: START, allDay: false }, "Asia/Tokyo"],
		[
			"all-day in another plan zone",
			{
				startDate: at("2026-07-04T15:00:00.000Z"),
				endDate: at("2026-07-09T15:00:00.000Z"),
				allDay: true,
				timeZone: "Asia/Tokyo",
			},
			"Europe/Madrid",
		],
	])("%s", async (_name, event, timeZone) => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty("nextSend");
		const { nextSend } = await load();
		const web = await import(
			new URL("../../web/src/domain/event-reminder.ts", import.meta.url).href
		);
		const leads = { startingLeadMin: 1440, expiringLeadMin: 1440 };
		const expected = web.reminderMilestones(event, leads, timeZone);
		const sent: Milestone[] = [];
		// One more than expected, so an extra milestone would show up.
		for (let i = 0; i <= expected.length; i++) {
			const result = nextSend(
				input({
					event,
					settings: settings({ ...leads, timeZone }),
					sent: [...sent],
					now: at("2026-01-01T00:00:00.000Z"),
				}),
			);
			if (!result?.kind) break;
			sent.push({ kind: result.kind, at: result.nextSendAt });
		}

		expect(sent).toEqual(expected);
	});
});

/** Reads a stored date back, whether it was written as Date or Timestamp. */
const asDate = (value: unknown): unknown =>
	value instanceof Timestamp ? value.toDate() : value;

const readSend = (value: unknown) => {
	const doc = value as ReturnType<typeof send>;
	return {
		...doc,
		nextSendAt: asDate(doc.nextSendAt),
		sent: doc.sent.map(({ kind, at }) => ({ kind, at: asDate(at) })),
	};
};

const storedEvent = (start = START, end = END) => ({
	startDate: Timestamp.fromDate(start),
	endDate: Timestamp.fromDate(end),
	allDay: false,
	memberIds: [UID, OTHER_UID],
});

const reminder = (userId: string, notify = true) => ({
	eventId: EVENT_ID,
	userId,
	notify,
});

const storedSend = (userId: string, sent: Milestone[]) => ({
	eventId: EVENT_ID,
	userId,
	kind: "expiring",
	nextSendAt: Timestamp.fromDate(EXPIRING.at),
	sent: sent.map(({ kind, at }) => ({ kind, at: Timestamp.fromDate(at) })),
});

/** In-memory stand-in for the Firestore reads and writes. */
const fakeDeps = ({
	event = storedEvent(),
	reminders = [reminder(UID)],
	sends = {} as Record<string, unknown>,
	accountSettings = {} as Record<string, unknown>,
} = {}) => ({
	getEvent: vi.fn(async (_eventId: string) => event),
	getReminder: vi.fn(async (_eventId: string, userId: string) =>
		reminders.find((r) => r.userId === userId),
	),
	listReminders: vi.fn(async (_eventId: string) => reminders),
	getSettings: vi.fn(
		async (userId: string) => accountSettings[userId] ?? settings(),
	),
	getSend: vi.fn(async (sendId: string) => sends[sendId]),
	saveSend: vi.fn(async (_sendId: string, _send: unknown) => {}),
	deleteSend: vi.fn(async (_sendId: string) => {}),
	now: () => NOW,
});

const SEND_ID = `${EVENT_ID}_${UID}`;
const OTHER_SEND_ID = `${EVENT_ID}_${OTHER_UID}`;

const saved = (deps: ReturnType<typeof fakeDeps>) =>
	Object.fromEntries(
		deps.saveSend.mock.calls.map(([id, doc]) => [id, readSend(doc)]),
	);

describe("handleReminderWritten", () => {
	it("saves the next send of that person", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleReminderWritten",
		);
		const { handleReminderWritten } = await load();
		const deps = fakeDeps();

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(saved(deps)).toEqual({ [SEND_ID]: send(STARTING) });
	});

	it.each([["switched off", [reminder(UID, false)]]])(
		"removes the send of a reminder %s",
		async (_name, reminders) => {
			await expect(import(MODULE_PATH)).resolves.toHaveProperty(
				"handleReminderWritten",
			);
			const { handleReminderWritten } = await load();
			const deps = fakeDeps({
				reminders,
				sends: { [SEND_ID]: storedSend(UID, []) },
			});

			await handleReminderWritten(EVENT_ID, UID, deps);

			expect(deps.deleteSend).toHaveBeenCalledWith(SEND_ID);
			expect(deps.saveSend).not.toHaveBeenCalled();
		},
	);

	it.each([
		["never created", {}],
		["deleted", { [SEND_ID]: storedSend(UID, []) }],
	])(
		"schedules with the account lead times a reminder %s",
		async (_name, sends) => {
			const { handleReminderWritten } = await load();
			const deps = fakeDeps({ reminders: [], sends });

			await handleReminderWritten(EVENT_ID, UID, deps);

			expect(saved(deps)).toEqual({ [SEND_ID]: send(STARTING) });
			expect(deps.deleteSend).not.toHaveBeenCalled();
		},
	);

	it("schedules nothing for someone outside the event", async () => {
		const { handleReminderWritten } = await load();
		const deps = fakeDeps({
			event: { ...storedEvent(), memberIds: [OTHER_UID] },
			reminders: [],
			sends: { [SEND_ID]: storedSend(UID, []) },
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(deps.saveSend).not.toHaveBeenCalled();
		expect(deps.deleteSend).toHaveBeenCalledWith(SEND_ID);
	});

	it("keeps what was sent when the reminder is switched off", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleReminderWritten",
		);
		const { handleReminderWritten } = await load();
		const deps = fakeDeps({
			reminders: [reminder(UID, false)],
			sends: { [SEND_ID]: storedSend(UID, [STARTING]) },
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(saved(deps)).toEqual({ [SEND_ID]: send(null, [STARTING]) });
		expect(deps.deleteSend).not.toHaveBeenCalled();
	});

	it("does not repeat a stored sent milestone", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleReminderWritten",
		);
		const { handleReminderWritten } = await load();
		const deps = fakeDeps({
			sends: { [SEND_ID]: storedSend(UID, [STARTING]) },
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(saved(deps)).toEqual({ [SEND_ID]: send(EXPIRING, [STARTING]) });
	});

	// The web schema defaults `allDay` to true (apps/web/src/domain/event.ts).
	it("schedules an event without allDay as all-day", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleReminderWritten",
		);
		const { handleReminderWritten } = await load();
		const { allDay: _allDay, ...event } = storedEvent();
		const deps = fakeDeps({ event: event as ReturnType<typeof storedEvent> });

		await handleReminderWritten(EVENT_ID, UID, deps);

		// All-day counts from 09:00 in Europe/Madrid: a day before that on 10 July.
		expect(saved(deps)).toEqual({
			[SEND_ID]: send({
				kind: "starting",
				at: new Date("2026-07-09T07:00:00.000Z"),
			}),
		});
	});

	it("schedules an all-day event from another plan zone using the plan's calendar day at 09:00 in the recipient's zone", async () => {
		const { handleReminderWritten } = await load();
		// 2026-07-05 00:00 and 2026-07-10 00:00 in Asia/Tokyo (UTC+9).
		// In Europe/Madrid (UTC+2) those instants fall on July 4 and July 9.
		const deps = fakeDeps({
			event: {
				startDate: Timestamp.fromDate(new Date("2026-07-04T15:00:00.000Z")),
				endDate: Timestamp.fromDate(new Date("2026-07-09T15:00:00.000Z")),
				allDay: true,
				timeZone: "Asia/Tokyo",
				memberIds: [UID, OTHER_UID],
			} as ReturnType<typeof storedEvent>,
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		// Day before 2026-07-05 at 09:00 CEST (UTC+2) = 2026-07-04T07:00:00.000Z.
		expect(saved(deps)).toEqual({
			[SEND_ID]: send({
				kind: "starting",
				at: new Date("2026-07-04T07:00:00.000Z"),
			}),
		});
	});
});

describe("handleEventWritten", () => {
	it("recalculates each person with their own settings and history", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventWritten",
		);
		const { handleEventWritten } = await load();
		const start = new Date("2026-08-10T16:00:00.000Z");
		const end = new Date("2026-08-12T18:00:00.000Z");
		const deps = fakeDeps({
			event: storedEvent(start, end),
			reminders: [reminder(UID), reminder(OTHER_UID)],
			sends: { [SEND_ID]: storedSend(UID, [STARTING]) },
			accountSettings: { [OTHER_UID]: settings({ starting: false }) },
		});

		await handleEventWritten(EVENT_ID, deps);

		expect(saved(deps)).toEqual({
			[SEND_ID]: send(
				{ kind: "starting", at: new Date("2026-08-09T16:00:00.000Z") },
				[STARTING],
			),
			[OTHER_SEND_ID]: {
				...send({
					kind: "expiring",
					at: new Date("2026-08-09T18:00:00.000Z"),
				}),
				userId: OTHER_UID,
			},
		});
	});
});

/** HU-1071: every member is recalculated, with or without a reminder. */
describe("handleEventWritten for every member", () => {
	const OTHER_STARTING = { ...send(STARTING), userId: OTHER_UID };

	it("schedules members that have no reminder", async () => {
		const { handleEventWritten } = await load();
		const deps = fakeDeps({ reminders: [] });

		await handleEventWritten(EVENT_ID, deps);

		expect(saved(deps)).toEqual({
			[SEND_ID]: send(STARTING),
			[OTHER_SEND_ID]: OTHER_STARTING,
		});
	});

	it("recalculates each member once, in their own scope", async () => {
		const { handleEventWritten } = await load();
		const deps = fakeDeps({ reminders: [reminder(UID)] });
		const inScope = vi.fn(async (run: (scoped: typeof deps) => Promise<void>) =>
			run(deps),
		);

		await handleEventWritten(EVENT_ID, deps, inScope);

		expect(inScope).toHaveBeenCalledTimes(2);
		expect(deps.saveSend).toHaveBeenCalledTimes(2);
	});

	it("keeps a silenced member silent", async () => {
		const { handleEventWritten } = await load();
		const deps = fakeDeps({ reminders: [reminder(UID, false)] });

		await handleEventWritten(EVENT_ID, deps);

		expect(saved(deps)).toEqual({ [OTHER_SEND_ID]: OTHER_STARTING });
	});

	it("cleans up first, then schedules who stays", async () => {
		const { handleEventWritten } = await load();
		const deps = {
			...fakeDeps({
				event: { ...storedEvent(), memberIds: [OTHER_UID] },
				reminders: [],
			}),
			removeStale: vi.fn(async (_eventId: string) => {}),
		};

		await handleEventWritten(EVENT_ID, deps);

		expect(deps.removeStale).toHaveBeenCalledWith(EVENT_ID);
		expect(saved(deps)).toEqual({ [OTHER_SEND_ID]: OTHER_STARTING });
		expect(deps.removeStale.mock.invocationCallOrder[0]).toBeLessThan(
			Number(deps.saveSend.mock.invocationCallOrder[0]),
		);
	});

	it("only cleans up after a deleted event", async () => {
		const { handleEventWritten } = await load();
		const deps = {
			...fakeDeps({ reminders: [] }),
			getEvent: vi.fn(async (_eventId: string) => undefined),
			removeStale: vi.fn(async (_eventId: string) => {}),
		};

		await handleEventWritten(EVENT_ID, deps);

		expect(deps.removeStale).toHaveBeenCalledWith(EVENT_ID);
		expect(deps.saveSend).not.toHaveBeenCalled();
	});
});

describe("triggers", () => {
	it.each([
		["onEventReminderWritten", /^eventReminders\/\{\w+\}$/],
		["onEventWritten", /^events\/\{\w+\}$/],
	])("exports %s on the planu database", async (name, path) => {
		await expect(import("./index.js")).resolves.toHaveProperty(name);
		// biome-ignore lint/suspicious/noExplicitAny: not exported yet.
		const functions: any = await import("./index.js");
		const { region, eventTrigger } = functions[name].__endpoint;

		expect(region).toEqual([FUNCTIONS_REGION]);
		expect(eventTrigger.eventType).toBe(
			"google.cloud.firestore.document.v1.written",
		);
		expect(eventTrigger.eventFilters.database).toBe("planu");
		expect(eventTrigger.eventFilterPathPatterns.document).toMatch(path);
	});

	// HU-1089 reverses HU-1052: the deploy step accepts the failure policy.
	it.each(["onEventReminderWritten", "onEventWritten"])(
		"declares retry on %s",
		async (name) => {
			// biome-ignore lint/suspicious/noExplicitAny: untyped __endpoint.
			const functions: any = await import("./index.js");
			const { eventTrigger } = functions[name].__endpoint;

			expect(eventTrigger.retry).toBe(true);
		},
	);
});

describe("ADR 0037", () => {
	const dir = new URL("../../../docs/adr/", import.meta.url);
	const findAdr = () =>
		readdirSync(dir).find((name) => /^0037-.+\.md$/.test(name));

	it("replaces the off-by-default reminder of ADR 0032", () => {
		const name = findAdr();

		expect(name).toBeDefined();
		expect(readFileSync(new URL(String(name), dir), "utf8")).toMatch(
			/\b0032\b/,
		);
	});

	it("is listed in the ADR index", () => {
		const name = findAdr();
		const index = readFileSync(new URL("README.md", dir), "utf8");

		expect(name).toBeDefined();
		expect(index).toContain(`](${name})`);
	});
});

describe("docs/backend.json", () => {
	it("writes down the scheduledSends contract", () => {
		const url = new URL("../../../docs/backend.json", import.meta.url);
		const { entities, firestore } = JSON.parse(readFileSync(url, "utf8"));
		const path = firestore.structure.find((entry: { path: string }) =>
			entry.path.startsWith("/scheduledSends/"),
		);

		expect(
			Object.keys(entities.ScheduledSend?.properties ?? {}).sort(),
		).toEqual(["eventId", "kind", "nextSendAt", "sent", "userId"]);
		expect(path?.definition.schema).toEqual({
			$ref: "#/entities/ScheduledSend",
		});
	});
});
