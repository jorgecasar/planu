/**
 * The opening hours a model proposes for a period event (HU-1046): the rule it
 * is given, and the validation that discards whatever is not valid.
 */

import { type EventKind, isMultiDaySpan } from "./event-plan.js";
import {
	MAX_CLOSED_DAYS,
	MAX_SHIFTS,
	type OpeningHours,
	type Shift,
	shiftSchema,
} from "./opening-hours.js";

export const HOURS_RULE = `- Add "shifts" and "closedDays" only when the source states the opening hours of a kind "window" event; never guess them.
- Each entry of "shifts" is {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","weekdays":[numbers],"opens":"HH:mm","closes":"HH:mm"}: the days it applies to, its weekdays (0 is Sunday, 6 is Saturday) and 24-hour times. One entry per opening, at most ${MAX_SHIFTS}.
- "closedDays" lists the closed dates, as YYYY-MM-DD, at most ${MAX_CLOSED_DAYS}. A weekday that is always closed is left out of "weekdays" instead.`;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A `YYYY-MM-DD` text as local midnight, or `null`. `new Date` would read it as
 * UTC, which west of Greenwich is the previous day.
 */
export function parseIsoDay(value: unknown): Date | null {
	const match =
		typeof value === "string" ? ISO_DAY.exec(value.trim()) : undefined;
	if (!match) return null;
	const [year, month, date] = [
		Number(match[1]),
		Number(match[2]),
		Number(match[3]),
	];
	const local = new Date(year, month - 1, date);
	// `new Date(26, …)` is 1926: the constructor maps two-digit years to the
	// 20th century.
	local.setFullYear(year);
	// `new Date(2026, 5, 32)` silently overflows into July.
	return local.getMonth() === month - 1 && local.getDate() === date
		? local
		: null;
}

function toShift(value: unknown): Shift | null {
	if (typeof value !== "object" || value === null) return null;
	const record = value as Record<string, unknown>;
	const parsed = shiftSchema.safeParse({
		...record,
		startDate: parseIsoDay(record["startDate"]),
		endDate: parseIsoDay(record["endDate"]),
	});
	return parsed.success ? parsed.data : null;
}

/** The valid entries of a list, capped; anything else is discarded. */
function validEntries<T>(
	value: unknown,
	parse: (entry: unknown) => T | null,
	max: number,
): T[] {
	if (!Array.isArray(value)) return [];
	return value
		.map(parse)
		.filter((entry): entry is T => entry !== null)
		.slice(0, max);
}

/** Only a period event has opening hours (ADR 0041). */
export function generatedHoursOf(
	record: Record<string, unknown>,
	event: {
		startDate: Date | null;
		endDate: Date | null;
		kind?: EventKind;
	},
): Partial<OpeningHours> {
	if (event.kind === "multiDay" || !isMultiDaySpan(event)) return {};
	const shifts = validEntries(record["shifts"], toShift, MAX_SHIFTS);
	const closedDays = validEntries(
		record["closedDays"],
		parseIsoDay,
		MAX_CLOSED_DAYS,
	);
	return {
		...(shifts.length > 0 ? { shifts } : {}),
		...(closedDays.length > 0 ? { closedDays } : {}),
	};
}
