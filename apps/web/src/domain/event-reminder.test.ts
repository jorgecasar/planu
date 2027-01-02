import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { LEAD_TIMES_MIN } from "./notification-settings.js";

type LeadTimeMin = (typeof LEAD_TIMES_MIN)[number];

type EventReminder = {
	notify: boolean;
	notifyLeadMin?: LeadTimeMin | undefined;
};

type ReminderMilestoneKind = "starting" | "expiring";

type ReminderMilestone = {
	kind: ReminderMilestoneKind;
	at: Date;
};

type EventDatesForReminder = {
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	allDay: boolean;
	timeZone?: string | undefined;
};

type ReminderLeads = {
	startingLeadMin: LeadTimeMin;
	expiringLeadMin: LeadTimeMin;
};

type EventReminderModule = {
	eventReminderSchema?: z.ZodType<EventReminder>;
	defaultEventReminder?: () => EventReminder;
	parseEventReminder?: (data: unknown) => EventReminder;
	reminderMilestones?: (
		event: EventDatesForReminder,
		leads: ReminderLeads,
		timeZone: string,
	) => ReminderMilestone[];
};

const MODULE = "./event-reminder.js";
const MADRID = "Europe/Madrid";
const SANTIAGO = "America/Santiago";
const MIN_MS = 60 * 1000;

async function loadEventReminder(): Promise<EventReminderModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as EventReminderModule;
	} catch {
		// Module does not exist yet before implementation.
		return {};
	}
}

describe("event reminder model", () => {
	it("defaults to notify on without a lead override", async () => {
		const { defaultEventReminder } = await loadEventReminder();
		expect(defaultEventReminder).toBeDefined();
		if (!defaultEventReminder) return;

		expect(defaultEventReminder()).toEqual({ notify: true });
	});

	it("schema defaults notify to false when omitted", async () => {
		const { eventReminderSchema } = await loadEventReminder();
		expect(eventReminderSchema).toBeDefined();
		if (!eventReminderSchema) return;

		expect(eventReminderSchema.safeParse({})).toEqual({
			success: true,
			data: { notify: false },
		});
	});

	it("schema accepts notify on or off with no notifyLeadMin", async () => {
		const { eventReminderSchema } = await loadEventReminder();
		expect(eventReminderSchema).toBeDefined();
		if (!eventReminderSchema) return;

		expect(eventReminderSchema.safeParse({ notify: false })).toEqual({
			success: true,
			data: { notify: false },
		});
		expect(eventReminderSchema.safeParse({ notify: true })).toEqual({
			success: true,
			data: { notify: true },
		});
	});

	it.each([...LEAD_TIMES_MIN])(
		"schema accepts allowed lead time %s",
		async (lead) => {
			const { eventReminderSchema } = await loadEventReminder();
			expect(eventReminderSchema).toBeDefined();
			if (!eventReminderSchema) return;

			expect(
				eventReminderSchema.safeParse({ notify: true, notifyLeadMin: lead }),
			).toEqual({
				success: true,
				data: { notify: true, notifyLeadMin: lead },
			});
		},
	);

	it.each([0, -60, 30, 90, 120, 720, 1441, 20160, "1440"])(
		"schema rejects notifyLeadMin outside LEAD_TIMES_MIN (%s)",
		async (lead) => {
			const { eventReminderSchema } = await loadEventReminder();
			expect(eventReminderSchema).toBeDefined();
			if (!eventReminderSchema) return;

			expect(
				eventReminderSchema.safeParse({ notify: true, notifyLeadMin: lead })
					.success,
			).toBe(false);
		},
	);

	it.each(["true", 1, null])(
		"schema rejects non-boolean notify (%s)",
		async (notify) => {
			const { eventReminderSchema } = await loadEventReminder();
			expect(eventReminderSchema).toBeDefined();
			if (!eventReminderSchema) return;

			expect(eventReminderSchema.safeParse({ notify }).success).toBe(false);
		},
	);

	it("parseEventReminder preserves valid reminders", async () => {
		const { parseEventReminder } = await loadEventReminder();
		expect(parseEventReminder).toBeDefined();
		if (!parseEventReminder) return;

		expect(parseEventReminder({ notify: true, notifyLeadMin: 1440 })).toEqual({
			notify: true,
			notifyLeadMin: 1440,
		});
		expect(parseEventReminder({ notify: true })).toEqual({ notify: true });
		expect(parseEventReminder({ notify: false })).toEqual({ notify: false });
	});

	it("parseEventReminder reads a missing reminder as notify on", async () => {
		const { parseEventReminder } = await loadEventReminder();
		expect(parseEventReminder).toBeDefined();
		if (!parseEventReminder) return;

		expect(parseEventReminder(undefined)).toEqual({ notify: true });
	});

	it.each([
		["null", null],
		["not an object", "yes"],
		["mistyped notify", { notify: "true" }],
		["lead outside the list", { notify: true, notifyLeadMin: 90 }],
	])(
		"parseEventReminder falls back to notify off when data is %s",
		async (_, data) => {
			const { parseEventReminder } = await loadEventReminder();
			expect(parseEventReminder).toBeDefined();
			if (!parseEventReminder) return;

			expect(parseEventReminder(data)).toEqual({ notify: false });
		},
	);
});

describe("reminderMilestones", () => {
	it.each([true, false])(
		"returns no milestones when an event has no dates (allDay=%s)",
		async (allDay) => {
			const { reminderMilestones } = await loadEventReminder();
			expect(reminderMilestones).toBeDefined();
			if (!reminderMilestones) return;

			expect(
				reminderMilestones(
					{ allDay },
					{ startingLeadMin: 1440, expiringLeadMin: 2880 },
					MADRID,
				),
			).toEqual([]);
			expect(
				reminderMilestones(
					{ startDate: null, endDate: null, allDay },
					{ startingLeadMin: 1440, expiringLeadMin: 2880 },
					MADRID,
				),
			).toEqual([]);
		},
	);

	it("returns starting, expiring and final reminder for a timed event with start and end", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// 2026-07-10 18:00 CEST to 2026-07-12 20:00 CEST
		const start = new Date("2026-07-10T16:00:00.000Z");
		const end = new Date("2026-07-12T18:00:00.000Z");

		expect(
			reminderMilestones(
				{ startDate: start, endDate: end, allDay: false },
				{ startingLeadMin: 1440, expiringLeadMin: 4320 },
				MADRID,
			),
		).toEqual([
			{ kind: "starting", at: new Date(start.getTime() - 1440 * MIN_MS) },
			{ kind: "expiring", at: new Date(end.getTime() - 4320 * MIN_MS) },
			// One day before 2026-07-12 at 09:00 CEST (UTC+2)
			{ kind: "expiring", at: new Date("2026-07-11T07:00:00.000Z") },
		]);
	});

	it("returns only expiring milestones when only endDate is present", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		const end = new Date("2026-07-12T18:00:00.000Z");

		expect(
			reminderMilestones(
				{ startDate: null, endDate: end, allDay: false },
				{ startingLeadMin: 60, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-07-10T18:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-07-11T07:00:00.000Z") },
		]);
	});

	it("uses 09:00 local in the given time zone for all-day events", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// Midnight 2026-07-05 and 2026-07-10 in Europe/Madrid (UTC+2).
		// In the runner zone (America/Santiago, UTC-4), both UTC instants fall on the previous day.
		const madridResult = reminderMilestones(
			{
				startDate: new Date("2026-07-04T22:00:00.000Z"),
				endDate: new Date("2026-07-09T22:00:00.000Z"),
				allDay: true,
			},
			{ startingLeadMin: 1440, expiringLeadMin: 2880 },
			MADRID,
		);
		expect(madridResult).toEqual([
			// 2026-07-04 09:00 CEST (start 2026-07-05 09:00 minus 1 day)
			{ kind: "starting", at: new Date("2026-07-04T07:00:00.000Z") },
			// 2026-07-08 09:00 CEST (end 2026-07-10 09:00 minus 2 days)
			{ kind: "expiring", at: new Date("2026-07-08T07:00:00.000Z") },
			// Final reminder: 2026-07-09 09:00 CEST
			{ kind: "expiring", at: new Date("2026-07-09T07:00:00.000Z") },
		]);

		// Midnight 2026-07-10 in America/Santiago (CLT, UTC-4) -> 09:00 CLT is 13:00Z.
		const santiagoResult = reminderMilestones(
			{
				startDate: null,
				endDate: new Date("2026-07-10T04:00:00.000Z"),
				allDay: true,
			},
			{ startingLeadMin: 1440, expiringLeadMin: 2880 },
			SANTIAGO,
		);
		expect(santiagoResult).toEqual([
			{ kind: "expiring", at: new Date("2026-07-08T13:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-07-09T13:00:00.000Z") },
		]);
	});

	it("drops the final reminder when another expiring milestone is less than 12 hours away", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// All-day end 2026-07-10 09:00 CEST with 1-day lead -> exact 0h gap with final reminder.
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-09T22:00:00.000Z"),
					allDay: true,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 1440 },
				MADRID,
			),
		).toEqual([{ kind: "expiring", at: new Date("2026-07-09T07:00:00.000Z") }]);

		// Timed end 2026-07-10 20:59 CEST with 1-day lead -> 11h59m after final reminder (09:00 CEST).
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-10T18:59:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 1440 },
				MADRID,
			),
		).toEqual([{ kind: "expiring", at: new Date("2026-07-09T18:59:00.000Z") }]);

		// Timed end 2026-07-09 22:00 CEST with 2-day lead -> 11h before final reminder (2026-07-08 09:00 CEST).
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-09T20:00:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([{ kind: "expiring", at: new Date("2026-07-07T20:00:00.000Z") }]);
	});

	it("keeps the final reminder when another expiring milestone is exactly 12 hours away", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// 12h after final reminder: 2026-07-09 09:00 CEST vs 2026-07-09 21:00 CEST.
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-10T19:00:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 1440 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-07-09T07:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-07-09T19:00:00.000Z") },
		]);

		// 12h before final reminder: 2026-07-07 21:00 CEST vs 2026-07-08 09:00 CEST.
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-09T19:00:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-07-07T19:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-07-08T07:00:00.000Z") },
		]);
	});

	it("keeps the final reminder when only a starting milestone is within 12 hours", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// 2026-07-11 18:00 CEST to 2026-07-12 20:00 CEST:
		// starting (3h lead) = 2026-07-11 15:00 CEST (6h from final reminder 09:00 CEST)
		// expiring (7d lead) = 2026-07-05 20:00 CEST
		expect(
			reminderMilestones(
				{
					startDate: new Date("2026-07-11T16:00:00.000Z"),
					endDate: new Date("2026-07-12T18:00:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 180, expiringLeadMin: 10080 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-07-05T18:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-07-11T07:00:00.000Z") },
			{ kind: "starting", at: new Date("2026-07-11T13:00:00.000Z") },
		]);
	});

	it("computes the final reminder from the local date, not the UTC date", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// 2026-07-10 00:30 CEST is 2026-07-09T22:30:00Z (previous day in UTC).
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-07-09T22:30:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-07-07T22:30:00.000Z") },
			// Day before 2026-07-10 in Madrid is 2026-07-09 at 09:00 CEST.
			{ kind: "expiring", at: new Date("2026-07-09T07:00:00.000Z") },
		]);
	});

	it("handles the spring-forward DST transition in Europe/Madrid", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// Clocks jump from 02:00 CET (+01) to 03:00 CEST (+02) on 2026-03-29.
		// All-day start 2026-03-29 (00:00 CET = 2026-03-28T23:00Z) -> 09:00 CEST = 2026-03-29T07:00Z.
		// All-day end 2026-03-30 (00:00 CEST = 2026-03-29T22:00Z) -> 09:00 CEST = 2026-03-30T07:00Z.
		const result = reminderMilestones(
			{
				startDate: new Date("2026-03-28T23:00:00.000Z"),
				endDate: new Date("2026-03-29T22:00:00.000Z"),
				allDay: true,
			},
			{ startingLeadMin: 1440, expiringLeadMin: 2880 },
			MADRID,
		);

		expect(result).toHaveLength(3);
		expect(result).toContainEqual({
			kind: "starting",
			at: new Date("2026-03-28T07:00:00.000Z"),
		});
		expect(result).toContainEqual({
			kind: "expiring",
			at: new Date("2026-03-28T07:00:00.000Z"),
		});
		expect(result).toContainEqual({
			kind: "expiring",
			at: new Date("2026-03-29T07:00:00.000Z"),
		});
	});

	it("handles the fall-back DST transition in Europe/Madrid", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// Clocks fall back from 03:00 CEST (+02) to 02:00 CET (+01) on 2026-10-25.
		// All-day end 2026-10-26 (00:00 CET = 2026-10-25T23:00Z) -> 09:00 CET = 2026-10-26T08:00Z.
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-10-25T23:00:00.000Z"),
					allDay: true,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-10-24T08:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-10-25T08:00:00.000Z") },
		]);

		// Timed end 2026-10-25 11:00 CET (10:00Z): final reminder is 2026-10-24 09:00 CEST (07:00Z, not 08:00Z).
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-10-25T10:00:00.000Z"),
					allDay: false,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-10-23T10:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-10-24T07:00:00.000Z") },
		]);
	});

	it("crosses the year boundary for the final reminder", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// Midnight 2027-01-01 in Europe/Madrid (CET, UTC+1) -> final reminder 2026-12-31 09:00 CET.
		expect(
			reminderMilestones(
				{
					startDate: null,
					endDate: new Date("2026-12-31T23:00:00.000Z"),
					allDay: true,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "expiring", at: new Date("2026-12-30T08:00:00.000Z") },
			{ kind: "expiring", at: new Date("2026-12-31T08:00:00.000Z") },
		]);
	});

	it("does not filter out past milestones", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		expect(
			reminderMilestones(
				{
					startDate: new Date("2020-07-04T22:00:00.000Z"),
					endDate: new Date("2020-07-09T22:00:00.000Z"),
					allDay: true,
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			),
		).toEqual([
			{ kind: "starting", at: new Date("2020-07-04T07:00:00.000Z") },
			{ kind: "expiring", at: new Date("2020-07-08T07:00:00.000Z") },
			{ kind: "expiring", at: new Date("2020-07-09T07:00:00.000Z") },
		]);
	});

	it("reads all-day calendar days in the plan zone and reminds at 09:00 in the recipient zone", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		// 2026-07-05 00:00 and 2026-07-10 00:00 in Asia/Tokyo (UTC+9).
		// In Europe/Madrid (UTC+2) those instants are 2026-07-04 17:00 and 2026-07-09 17:00.
		const result = reminderMilestones(
			{
				startDate: new Date("2026-07-04T15:00:00.000Z"),
				endDate: new Date("2026-07-09T15:00:00.000Z"),
				allDay: true,
				timeZone: "Asia/Tokyo",
			},
			{ startingLeadMin: 1440, expiringLeadMin: 2880 },
			MADRID,
		);

		expect(result).toEqual([
			// 2026-07-04 09:00 CEST (start 2026-07-05 09:00 CEST minus 1 day)
			{ kind: "starting", at: new Date("2026-07-04T07:00:00.000Z") },
			// 2026-07-08 09:00 CEST (end 2026-07-10 09:00 CEST minus 2 days)
			{ kind: "expiring", at: new Date("2026-07-08T07:00:00.000Z") },
			// Final reminder: 2026-07-09 09:00 CEST
			{ kind: "expiring", at: new Date("2026-07-09T07:00:00.000Z") },
		]);
	});

	it("keeps timed plans instant-based even when the plan has another zone", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		const start = new Date("2026-07-10T16:00:00.000Z");
		const end = new Date("2026-07-12T18:00:00.000Z");

		expect(
			reminderMilestones(
				{
					startDate: start,
					endDate: end,
					allDay: false,
					timeZone: "Asia/Tokyo",
				},
				{ startingLeadMin: 1440, expiringLeadMin: 4320 },
				MADRID,
			),
		).toEqual([
			{ kind: "starting", at: new Date(start.getTime() - 1440 * MIN_MS) },
			{ kind: "expiring", at: new Date(end.getTime() - 4320 * MIN_MS) },
			{ kind: "expiring", at: new Date("2026-07-11T07:00:00.000Z") },
		]);
	});

	it("treats an invalid plan timeZone as none for all-day reminders", async () => {
		const { reminderMilestones } = await loadEventReminder();
		expect(reminderMilestones).toBeDefined();
		if (!reminderMilestones) return;

		let result: ReminderMilestone[] | undefined;
		let error: unknown;
		try {
			result = reminderMilestones(
				{
					startDate: new Date("2026-07-04T22:00:00.000Z"),
					endDate: null,
					allDay: true,
					timeZone: "Not/A_Zone",
				},
				{ startingLeadMin: 1440, expiringLeadMin: 2880 },
				MADRID,
			);
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeUndefined();
		expect(result).toEqual([
			{ kind: "starting", at: new Date("2026-07-04T07:00:00.000Z") },
		]);
	});
});
