import type { PlanuEvent } from "./event.js";

/** How long a timed event with no declared end is assumed to last. */
export const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

/** The last instant of `date`'s local day, at millisecond precision. */
function endOfDay(date: Date): Date {
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
		23,
		59,
		59,
		999,
	);
}

/**
 * When an event stops being ongoing: the project's single answer, shared by
 * the listing, the agenda, the calendar and the filters. `null` only for an
 * event with no dates.
 *
 * - **Start and end**: the end (all-day: the end of its local day). An end
 *   before the start collapses to the start, like inconsistent legacy data
 *   always has.
 * - **Only a start, all-day**: it closes at the end of that day.
 * - **Only a start, with a time**: it lasts two hours
 *   (`DEFAULT_DURATION_MS`). No data is migrated: the rule is applied on
 *   read, so the stored event stays exactly as the user saved it.
 * - **Only an end**: a deadline; it closes there.
 */
export function effectiveEnd(
	event: Pick<PlanuEvent, "startDate" | "endDate" | "allDay">,
): Date | null {
	const start = event.startDate ?? null;
	const end = event.endDate ?? null;
	const { allDay } = event;
	const wrap = (date: Date) => (allDay ? endOfDay(date) : date);

	if (start && end) {
		return wrap(end.getTime() >= start.getTime() ? end : start);
	}
	if (start) {
		return allDay
			? endOfDay(start)
			: new Date(start.getTime() + DEFAULT_DURATION_MS);
	}
	return end ? wrap(end) : null;
}
