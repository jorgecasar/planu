import { z } from "zod";
import { LEAD_TIMES_MIN } from "./notification-settings.js";
import { planTimeZone } from "./shown-time-zone.js";

/** The reminder one person sets on one event. */
export const eventReminderSchema = z.object({
	notify: z.boolean().default(false),
	notifyLeadMin: z.literal(LEAD_TIMES_MIN).optional(),
});

export type EventReminder = z.infer<typeof eventReminderSchema>;

/** What a person with no stored reminder gets. */
export const defaultEventReminder = (): EventReminder => ({ notify: true });

/**
 * A missing reminder reads as the default. Invalid data reads as off: an alert
 * is never sent on a guess.
 */
export const parseEventReminder = (data: unknown): EventReminder => {
	if (data === undefined) return defaultEventReminder();
	const result = eventReminderSchema.safeParse(data);
	return result.success ? result.data : { notify: false };
};

export type ReminderMilestone = {
	kind: "starting" | "expiring";
	at: Date;
};

export type ReminderEventDates = {
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	allDay: boolean;
	/** The plan's zone: it says which days an all-day plan covers. */
	timeZone?: string | undefined;
};

export type ReminderLeads = {
	startingLeadMin: (typeof LEAD_TIMES_MIN)[number];
	expiringLeadMin: (typeof LEAD_TIMES_MIN)[number];
};

const MINUTE_MS = 60 * 1000;
/** Local hour of the final reminder, and where all-day events count from. */
const REMINDER_HOUR = 9;
const MIN_GAP_MS = 12 * 60 * MINUTE_MS;

/** The wall clock of `instant` in `timeZone`, encoded as if it were UTC. */
function wallClock(instant: number, timeZone: string): Date {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(instant);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		Number(parts.find((part) => part.type === type)?.value);
	return new Date(
		Date.UTC(
			get("year"),
			get("month") - 1,
			get("day"),
			get("hour"),
			get("minute"),
			get("second"),
		),
	);
}

/** 09:00 in `timeZone`, `daysBefore` days ahead of the day of `date` in `dayZone`. */
function localNine(
	date: Date,
	timeZone: string,
	dayZone: string,
	daysBefore = 0,
): Date {
	const local = wallClock(date.getTime(), dayZone);
	const target = Date.UTC(
		local.getUTCFullYear(),
		local.getUTCMonth(),
		local.getUTCDate() - daysBefore,
		REMINDER_HOUR,
	);
	const offset = (instant: number) =>
		wallClock(instant, timeZone).getTime() - instant;
	// Second pass: the offset may differ across a DST change.
	return new Date(target - offset(target - offset(target)));
}

const before = (date: Date, leadMin: number): Date =>
	new Date(date.getTime() - leadMin * MINUTE_MS);

/** The expiring alert plus the final reminder, unless both are too close. */
function expiringMilestones(
	end: Date,
	allDay: boolean,
	leadMin: number,
	timeZone: string,
	dayZone: string,
): ReminderMilestone[] {
	const expiring = before(
		allDay ? localNine(end, timeZone, dayZone) : end,
		leadMin,
	);
	const final = localNine(end, timeZone, dayZone, 1);
	const tooClose = Math.abs(final.getTime() - expiring.getTime()) < MIN_GAP_MS;
	const instants = tooClose ? [expiring] : [expiring, final];
	return instants.map((at) => ({ kind: "expiring", at }));
}

/**
 * Alert instants of an event, oldest first. Past ones are included: the
 * caller decides what to send. `timeZone` is an IANA name.
 */
export function reminderMilestones(
	event: ReminderEventDates,
	leads: ReminderLeads,
	timeZone: string,
): ReminderMilestone[] {
	const { startDate, endDate, allDay } = event;
	// Whole days are the plan's; timed plans are instants, read where one is.
	const dayZone = (allDay && planTimeZone(event)) || timeZone;
	const milestones: ReminderMilestone[] = [];
	if (startDate) {
		const start = allDay ? localNine(startDate, timeZone, dayZone) : startDate;
		const at = before(start, leads.startingLeadMin);
		milestones.push({ kind: "starting", at });
	}
	if (endDate) {
		milestones.push(
			...expiringMilestones(
				endDate,
				allDay,
				leads.expiringLeadMin,
				timeZone,
				dayZone,
			),
		);
	}
	return milestones.sort((a, b) => a.at.getTime() - b.at.getTime());
}
