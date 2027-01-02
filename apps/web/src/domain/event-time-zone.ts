import { toDateFields } from "./date-fields.js";
import type { PlanuEvent } from "./event.js";
import { completeEnd } from "./event-period.js";
import { toInputDate, toInputTime } from "./format-dates.js";
import { planTimeZone } from "./shown-time-zone.js";

/** IANA name of the zone this device writes its hours in. */
export function deviceTimeZone(): string {
	return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

type Dated = Partial<
	Pick<PlanuEvent, "startDate" | "endDate" | "plannedAt" | "timeZone">
>;

const DATE_KEYS = ["startDate", "endDate", "plannedAt"] as const;

/** What the clock of `timeZone` reads at `date`, as `Date` arguments. */
function wallParts(date: Date, timeZone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
	}).formatToParts(date);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		Number(parts.find((part) => part.type === type)?.value);
	return [
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
	] as const;
}

/** The wall clock of `date` in `timeZone`, as a local date of this device. */
function toWall(date: Date, timeZone: string): Date {
	return new Date(...wallParts(date, timeZone));
}

/**
 * ISO 8601 with the offset `timeZone` has at that instant. Computed in UTC: a
 * wall clock this device skips in its own DST change must not move.
 */
export function toZonedIso(date: Date, timeZone: string): string {
	const wall = new Date(Date.UTC(...wallParts(date, timeZone)));
	wall.setUTCSeconds(date.getUTCSeconds());
	const offset = Math.round((wall.getTime() - date.getTime()) / 60_000);
	const pad = (value: number) => String(value).padStart(2, "0");
	const minutes = Math.abs(offset);
	const sign = offset < 0 ? "-" : "+";
	return `${wall.toISOString().slice(0, 19)}${sign}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** The instant at which `timeZone` reads what this device reads in `wall`. */
function fromWall(wall: Date, timeZone: string): Date {
	const asUtc = (date: Date) =>
		Date.UTC(
			date.getFullYear(),
			date.getMonth(),
			date.getDate(),
			date.getHours(),
			date.getMinutes(),
		);
	const target = asUtc(wall);
	const offset = (instant: number) =>
		asUtc(toWall(new Date(instant), timeZone)) - instant;
	// Second pass: the offset may differ across a DST change.
	return new Date(target - offset(target - offset(target)));
}

/**
 * The event with its dates as its zone reads them, so that the local-time
 * code of the form works unchanged. Without a zone, the same event.
 */
export function inPlanZone<T extends Dated>(event: T): T {
	const zone = planTimeZone(event);
	if (!zone) return event;
	const wall: Dated = {};
	for (const key of DATE_KEYS) {
		const date = event[key];
		if (date) wall[key] = toWall(date, zone);
	}
	return { ...event, ...wall };
}

/**
 * Undoes `inPlanZone`: the instants behind the dates written in the zone of
 * `stored`. An untouched date keeps its stored instant exactly.
 */
export function fromPlanZone<T extends Dated>(
	written: T,
	stored: Dated | undefined,
): T {
	const zone = stored && planTimeZone(stored);
	if (!zone) return written;
	const instants: Dated = {};
	for (const key of DATE_KEYS) {
		const date = written[key];
		if (!date) continue;
		const before = stored[key];
		instants[key] =
			before && toWall(before, zone).getTime() === date.getTime()
				? before
				: fromWall(date, zone);
	}
	return { ...written, ...instants };
}

/** The dates and hours as written, to the minute the form works with. */
function writtenWhen(event: PlanuEvent): string {
	const { plannedAt } = event;
	return JSON.stringify([
		toDateFields(completeEnd(event)),
		toInputDate(plannedAt) + toInputTime(plannedAt),
	]);
}

/**
 * The zone a save carries (ADR 0054): the plan keeps its own. Without one,
 * this device's for a new plan or changed dates and hours.
 */
export function timeZoneToSave(
	stored: PlanuEvent | undefined,
	next: PlanuEvent,
): Pick<PlanuEvent, "timeZone"> {
	const zone = stored && planTimeZone(stored);
	if (zone) return { timeZone: zone };
	if (!stored || writtenWhen(stored) !== writtenWhen(next)) {
		return { timeZone: deviceTimeZone() };
	}
	return stored.timeZone ? { timeZone: stored.timeZone } : {};
}
