import { defaultEnd } from "./event-period.js";
import { spansSeveralDays } from "./event-plan.js";
import { toInputDate, toInputTime } from "./format-dates.js";

/**
 * The editor's four date inputs, as the strings the browser hands over:
 * `YYYY-MM-DD` for the dates, `HH:mm` for the times, `""` when empty.
 */
export interface DateFields {
	startDate: string;
	startTime: string;
	endDate: string;
	endTime: string;
}

/** An event's period as the model stores it. */
export interface EventPeriod {
	startDate: Date | null;
	endDate: Date | null;
	allDay: boolean;
}

/** A `YYYY-MM-DD` naming a real day, as local midnight; else `undefined`. */
export function parseInputDate(value: string | null): Date | undefined {
	if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
	const date = new Date(`${value}T00:00:00`);
	return toInputDate(date) === value ? date : undefined;
}

/**
 * Fills the four inputs from an event or a draft.
 *
 * An event without `allDay` (older than the flag) reads as all-day, so its
 * time inputs stay empty instead of showing a meaningless midnight.
 */
export function toDateFields(period: {
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	allDay?: boolean | undefined;
}): DateFields {
	const allDay = period.allDay ?? true;
	return {
		startDate: toInputDate(period.startDate),
		startTime: allDay ? "" : toInputTime(period.startDate),
		endDate: toInputDate(period.endDate),
		endTime: allDay ? "" : toInputTime(period.endDate),
	};
}

/**
 * Reads the four inputs back into the model's period.
 *
 * Decision 4 of the hours spec: the flag belongs to the whole event, not to
 * each endpoint. Writing either time declares it timed; clearing both
 * returns it to all-day.
 *
 * The second clause guards a case the four fields don't prevent: typing
 * only a time with no date at all. With no date, allDay "doesn't mean
 * anything — it's saved as true and never read" (spec's data model
 * section), so a date-less submission stays all-day regardless of what's in
 * the time fields.
 *
 * Dates are built in local time, the browser time of whoever is editing; a
 * date without a time starts at midnight.
 */
export function fromDateFields(fields: DateFields): EventPeriod {
	const allDay =
		(fields.startTime === "" && fields.endTime === "") ||
		(fields.startDate === "" && fields.endDate === "");
	const date = (value: string, time: string) =>
		value === ""
			? null
			: new Date(`${value}T${time === "" ? "00:00" : time}:00`);
	return {
		startDate: date(fields.startDate, fields.startTime),
		endDate: date(fields.endDate, fields.endTime),
		allDay,
	};
}

/** Whether a one-day end time falls on the day after. */
export function isNextDayEnd({ startTime, endTime }: DateFields): boolean {
	return startTime !== "" && endTime !== "" && endTime < startTime;
}

/**
 * The end date of a one-day event, which the form doesn't ask for. Without a
 * day there is nothing to derive from, so the end it already had is kept.
 */
export function oneDayEndDate(fields: DateFields): string {
	if (fields.startDate === "") return fields.endDate;
	if (!isNextDayEnd(fields)) return fields.startDate;
	const day = new Date(`${fields.startDate}T00:00:00`);
	day.setDate(day.getDate() + 1);
	return toInputDate(day);
}

/**
 * The end the four inputs show once the start changes (HU-786: an event
 * never has only a start).
 *
 * - With `endIsAuto` — the end is empty or still the one this function put
 *   there — it follows the start: the same day when all-day, one hour later
 *   with a time (`defaultEnd`). Moving the start drags it along.
 * - An end the person chose is theirs. Only one gap is filled: a start time
 *   with an end on the same day and no end time, which would otherwise read
 *   as midnight, before the start.
 *
 * Without a start date there is nothing to follow, and the same object comes
 * back.
 */
export function followStart(
	fields: DateFields,
	endIsAuto: boolean,
): DateFields {
	const { startDate, startTime, endDate, endTime } = fields;
	const missingTime =
		startTime !== "" &&
		endTime === "" &&
		(endDate === "" || endDate === startDate);
	if (startDate === "" || !(endIsAuto || missingTime)) return fields;
	const allDay = startTime === "";
	const start = new Date(`${startDate}T${allDay ? "00:00" : startTime}:00`);
	const end = defaultEnd(start, allDay);
	return {
		startDate,
		startTime,
		endDate: toInputDate(end),
		endTime: allDay ? "" : toInputTime(end),
	};
}

/** The moment the period starts, only once it has both a day and a time. */
export function startMoment(fields: DateFields): Date | undefined {
	if (!fields.startDate || !fields.startTime) return undefined;
	return fromDateFields(fields).startDate ?? undefined;
}

/** The fields with those ends of the period emptied. */
export function clearEdges(
	fields: DateFields,
	edges: readonly ("start" | "end")[],
): DateFields {
	const next = { ...fields };
	for (const edge of edges) {
		next[`${edge}Date`] = "";
		next[`${edge}Time`] = "";
	}
	return next;
}

/**
 * A period of several days ended on the day it starts, for "One day";
 * `undefined` when it already is one day.
 */
export function endOnStartDay(now: DateFields): DateFields | undefined {
	if (!spansSeveralDays(fromDateFields(now))) return undefined;
	const { startDate, startTime, endTime } = now;
	const endsBeforeStart = endTime !== "" && endTime < startTime;
	return {
		...now,
		endDate: startDate,
		endTime: endsBeforeStart ? startTime : endTime,
	};
}

/** A typed value past the other end of the period is pulled back to it. */
function clampToPeriod(
	name: keyof DateFields,
	value: string,
	now: DateFields,
	endIsAuto: boolean,
): string {
	if (!value) return value;
	const { startDate, startTime, endDate } = now;
	if (name === "endDate" && startDate && value < startDate) return startDate;
	// An automatic end moves with the start instead of holding it back.
	if (name === "startDate" && !endIsAuto && endDate && value > endDate)
		return endDate;
	const sameDay = startDate !== "" && startDate === endDate;
	if (name === "endTime" && startTime && sameDay && value < startTime)
		return startTime;
	return value;
}

/** A same-day end time left earlier than the start is pulled up to it. */
function pullUpEndTime(fields: DateFields): DateFields {
	const { startDate, startTime, endDate, endTime } = fields;
	const sameDay = startDate !== "" && startDate === endDate;
	if (!sameDay || !startTime || !endTime || endTime >= startTime) return fields;
	return { ...fields, endTime: startTime };
}

/** Emptying the day takes the end date with it: it can't be seen. */
function derivedEndDate(changed: keyof DateFields, next: DateFields): string {
	if (changed === "startDate" && !next.startDate) return "";
	return oneDayEndDate(next);
}

/**
 * The fields after the person writes `typed` into `name`: the value that field
 * keeps, the whole period, and whether the end still follows the start.
 */
export function changeDateField(
	now: DateFields,
	name: keyof DateFields,
	typed: string,
	{ endIsAuto, oneDay }: { endIsAuto: boolean; oneDay: boolean },
): { value: string; next: DateFields; endIsAuto: boolean } {
	const value = oneDay ? typed : clampToPeriod(name, typed, now, endIsAuto);
	const startChanged = name.startsWith("start");
	let next: DateFields = { ...now, [name]: value };
	if (startChanged) next = followStart(next, endIsAuto);
	if (oneDay) next.endDate = derivedEndDate(name, next);
	const auto = startChanged ? endIsAuto : !next.endDate && !next.endTime;
	// Moving the start, or making both dates the same day, can leave an end
	// time that is now earlier than the start.
	if (!oneDay && name !== "endTime") next = pullUpEndTime(next);
	return { value, next, endIsAuto: auto };
}
