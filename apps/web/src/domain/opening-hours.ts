import { z } from "zod";
import type { PlanuEvent } from "./event.js";
import { localDay } from "./local-day.js";

/**
 * Opening hours of a period event: shifts and closed days (HU-1040).
 * Dates are compared by local day (ADR 0010).
 */

/** The most entries an event stores (ADR 0041). */
export const MAX_SHIFTS = 10;
export const MAX_CLOSED_DAYS = 100;

/** Zero-padded 24h "HH:mm", so two times compare correctly as strings. */
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const shiftSchema = z
	.object({
		startDate: z.date(),
		endDate: z.date(),
		/** As `Date.getDay()`: 0 is Sunday. */
		weekdays: z.array(z.number().int().min(0).max(6)).min(1),
		opens: time,
		closes: time,
	})
	.refine((shift) => localDay(shift.startDate) <= localDay(shift.endDate), {
		path: ["endDate"],
	})
	.refine((shift) => shift.opens < shift.closes, { path: ["closes"] });

export const openingHoursSchema = () =>
	z.object({
		shifts: z.array(shiftSchema),
		closedDays: z.array(z.date()),
	});

export type Shift = z.infer<typeof shiftSchema>;

export type OpeningHours = z.infer<ReturnType<typeof openingHoursSchema>>;

const timeOfDay = (date: Date): string =>
	[date.getHours(), date.getMinutes()]
		.map((part) => String(part).padStart(2, "0"))
		.join(":");

function coversDay(shift: Shift, at: Date): boolean {
	const day = localDay(at);
	return (
		localDay(shift.startDate) <= day &&
		day <= localDay(shift.endDate) &&
		shift.weekdays.includes(at.getDay())
	);
}

/** The opening minute is inside the shift; the closing minute is not. */
function covers(shift: Shift, at: Date): boolean {
	const now = timeOfDay(at);
	return coversDay(shift, at) && shift.opens <= now && now < shift.closes;
}

function isListedClosed(hours: OpeningHours, at: Date): boolean {
	const day = localDay(at);
	return hours.closedDays.some((closed) => localDay(closed) === day);
}

/**
 * HU-1174: closed all day, because it is listed or no shift covers it.
 * Without shifts, only the listed days are known to be closed.
 */
export function isClosedDay(hours: OpeningHours, at: Date): boolean {
	if (isListedClosed(hours, at)) return true;
	return (
		hours.shifts.length > 0 &&
		!hours.shifts.some((shift) => coversDay(shift, at))
	);
}

export type HoursWarning = "closedDay" | "outsideHours";

/** What the plan's day, and its time once written, deserve (HU-1174). */
export function planWarning(
	hours: OpeningHours | undefined,
	day: Date | undefined,
	moment: Date | undefined,
): HoursWarning | undefined {
	if (!hours || !day) return undefined;
	if (isClosedDay(hours, day)) return "closedDay";
	if (!moment || hours.shifts.length === 0) return undefined;
	return isOpenAt({}, hours, moment) ? undefined : "outsideHours";
}

/**
 * HU-1044: whether planning at `at` deserves a warning. Never without
 * configured hours, nor for `multiDay` events, which shifts don't apply to.
 */
export function shouldWarnOutsideHours(
	event: Pick<Partial<PlanuEvent>, "kind">,
	hours: OpeningHours | undefined,
	at: Date,
): boolean {
	if (!hours || event.kind === "multiDay") return false;
	return !isOpenAt(event, hours, at);
}

/**
 * Shifts never apply to `multiDay` events; no kind means a period event.
 * A closed day wins over any shift.
 */
export function isOpenAt(
	event: Pick<Partial<PlanuEvent>, "kind">,
	hours: OpeningHours,
	at: Date,
): boolean {
	if (event.kind === "multiDay") return false;
	if (isListedClosed(hours, at)) return false;
	return hours.shifts.some((shift) => covers(shift, at));
}
