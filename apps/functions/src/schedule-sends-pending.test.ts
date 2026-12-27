import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import {
	handleEventWritten,
	handleReminderWritten,
	handleSettingsWritten,
	type SettingsScheduleDeps,
} from "./schedule-sends.js";

/**
 * HU-1087: a recalculation that runs after the scheduled instant, but before the
 * sender, keeps the stored pending alert while it is still wanted and unsent.
 */

type Data = Record<string, unknown>;

interface Milestone {
	kind: "starting" | "expiring";
	at: Date;
}

const EVENT_ID = "MARKER_EVENT";
const UID = "MARKER_UID_A";
const SEND_ID = `${EVENT_ID}_${UID}`;

const START = new Date("2026-07-10T16:00:00.000Z");
const END = new Date("2026-07-12T18:00:00.000Z");

/** Milestones of START/END with the settings below, oldest first. */
const STARTING: Milestone = {
	kind: "starting",
	at: new Date("2026-07-09T16:00:00.000Z"),
};
const EXPIRING: Milestone = {
	kind: "expiring",
	at: new Date("2026-07-09T18:00:00.000Z"),
};
const FINAL: Milestone = {
	kind: "expiring",
	at: new Date("2026-07-11T07:00:00.000Z"),
};

/** Five minutes after STARTING: the sender has not run yet. */
const JUST_AFTER = new Date("2026-07-09T16:05:00.000Z");

const settings = (over: Data = {}): Data => ({
	consentVersion: 1,
	starting: true,
	expiring: true,
	startingLeadMin: 1440,
	expiringLeadMin: 4320,
	timeZone: "Europe/Madrid",
	...over,
});

const event = (over: Data = {}): Data => ({
	startDate: Timestamp.fromDate(START),
	endDate: Timestamp.fromDate(END),
	allDay: false,
	memberIds: [UID],
	...over,
});

const stored = (next: Milestone | null, sent: Milestone[] = []): Data => ({
	eventId: EVENT_ID,
	userId: UID,
	kind: next?.kind ?? null,
	nextSendAt: next ? Timestamp.fromDate(next.at) : null,
	sent: sent.map(({ kind, at }) => ({ kind, at: Timestamp.fromDate(at) })),
});

const millis = (value: unknown): number | null => {
	if (value instanceof Date) return value.getTime();
	return value instanceof Timestamp ? value.toMillis() : null;
};

interface World {
	now?: Date;
	send?: Data;
	event?: Data;
	settings?: Data;
	reminder?: Data;
}

/** One person, one event; writes are applied so the end state can be read. */
const world = (over: World = {}) => {
	const sends = new Map<string, Data>();
	if (over.send) sends.set(SEND_ID, over.send);
	const reminders = over.reminder ? [over.reminder] : [];
	const deps: SettingsScheduleDeps = {
		getEvent: async () => over.event ?? event(),
		getReminder: async () => over.reminder,
		listReminders: async () => reminders,
		listUserReminders: async () => reminders,
		listUserEventIds: async () => [EVENT_ID],
		getSettings: async () => over.settings ?? settings(),
		getSend: async (id) => sends.get(id),
		saveSend: async (id, send) => {
			sends.set(id, { ...send });
		},
		deleteSend: async (id) => {
			sends.delete(id);
		},
		now: () => over.now ?? JUST_AFTER,
	};

	/** The stored document with plain instants, whatever type was written. */
	const state = () => {
		const data = sends.get(SEND_ID);
		if (!data) return undefined;
		return {
			kind: data["kind"],
			nextSendAt: millis(data["nextSendAt"]),
			sent: (data["sent"] as Data[]).map((entry) => ({
				kind: entry["kind"],
				at: millis(entry["at"]),
			})),
		};
	};
	return { deps, state };
};

const pending = (next: Milestone | null, sent: Milestone[] = []) => ({
	kind: next?.kind ?? null,
	nextSendAt: next?.at.getTime() ?? null,
	sent: sent.map(({ kind, at }) => ({ kind, at: at.getTime() })),
});

const recalculations: [
	string,
	(deps: SettingsScheduleDeps) => Promise<void>,
][] = [
	["reminder", (deps) => handleReminderWritten(EVENT_ID, UID, deps)],
	["event", (deps) => handleEventWritten(EVENT_ID, deps)],
	["settings", (deps) => handleSettingsWritten(UID, deps)],
];

describe.each(recalculations)("a late %s recalculation", (_name, run) => {
	it("keeps the stored alert pending", async () => {
		const { deps, state } = world({ send: stored(STARTING) });

		await run(deps);

		expect(state()).toEqual(pending(STARTING));
	});
});

describe("a stored alert that is due", () => {
	it("stays pending at the very instant it is due", async () => {
		const { deps, state } = world({ now: STARTING.at, send: stored(STARTING) });

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(STARTING));
	});

	it("stays pending, keeping the history", async () => {
		const { deps, state } = world({
			now: new Date("2026-07-09T18:05:00.000Z"),
			send: stored(EXPIRING, [STARTING]),
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(EXPIRING, [STARTING]));
	});

	it("stays ahead of a later instant that also passed", async () => {
		const { deps, state } = world({
			now: new Date("2026-07-09T18:05:00.000Z"),
			send: stored(STARTING),
		});

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(STARTING));
	});
});

describe("a past instant that was never stored", () => {
	it.each<[string, World, Milestone[]]>([
		["there is no document", {}, []],
		["a later one is pending", { send: stored(EXPIRING) }, []],
		["only history is stored", { send: stored(null, [FINAL]) }, [FINAL]],
	])("is not scheduled when %s", async (_case, over, sent) => {
		const { deps, state } = world(over);

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(EXPIRING, sent));
	});
});

describe("a due alert that is no longer wanted", () => {
	it.each<[string, World]>([
		["the reminder is off", { reminder: { userId: UID, notify: false } }],
		["consent is withdrawn", { settings: settings({ consentVersion: 0 }) }],
		["the person left", { event: event({ memberIds: [] }) }],
	])("is dropped when %s", async (_case, over) => {
		const { deps, state } = world({ ...over, send: stored(STARTING) });

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toBeUndefined();
	});

	const MOVED = event({
		startDate: Timestamp.fromDate(new Date("2026-08-10T16:00:00.000Z")),
		endDate: Timestamp.fromDate(new Date("2026-08-12T18:00:00.000Z")),
	});

	it.each<[string, World, Milestone]>([
		[
			"its kind is disabled",
			{ settings: settings({ starting: false }) },
			EXPIRING,
		],
		[
			"the event moved",
			{ event: MOVED },
			{ kind: "starting", at: new Date("2026-08-09T16:00:00.000Z") },
		],
		[
			"the lead time changed",
			{ settings: settings({ startingLeadMin: 60 }) },
			EXPIRING,
		],
	])("is replaced when %s", async (_case, over, next) => {
		const { deps, state } = world({ ...over, send: stored(STARTING) });

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(next));
	});

	it("is not pending again once it was sent", async () => {
		const { deps, state } = world({ send: stored(STARTING, [STARTING]) });

		await handleReminderWritten(EVENT_ID, UID, deps);

		expect(state()).toEqual(pending(EXPIRING, [STARTING]));
	});
});
