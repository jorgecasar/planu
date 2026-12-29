import { msg } from "@lit/localize";
import { eventSchema, type PlanuEvent } from "./event.js";
import { localDay } from "./local-day.js";

/**
 * HU-786: an event never has only a start. It has no dates, only an end (a
 * deadline), or a start and an end. Whoever gives a start without an end —
 * the person in the editor, the AI, a legacy document — gets the end these
 * defaults give, which the person can then change.
 *
 * The same values as migration 0001 (`apps/functions/src/migrations`), which
 * completes the documents saved before this rule.
 */

/** One hour: what a timed event lasts when only its start is known. */
export const DEFAULT_TIMED_DURATION_MS = 60 * 60 * 1000;

type Period = Pick<PlanuEvent, "startDate" | "endDate">;

export { localDay };

/** The end for a start with no end: the same day if all-day, one hour later if timed. */
export function defaultEnd(start: Date, allDay: boolean): Date {
	return new Date(start.getTime() + (allDay ? 0 : DEFAULT_TIMED_DURATION_MS));
}

/** Whether the period breaks the rule: a start and no end. */
export function hasOnlyStart(period: Partial<Period>): boolean {
	return Boolean(period.startDate) && !period.endDate;
}

/**
 * The same period with its end completed when it only has a start; the very
 * same object otherwise.
 */
export function completeEnd<T extends Partial<Period> & { allDay: boolean }>(
	period: T,
): T {
	return period.startDate && hasOnlyStart(period)
		? { ...period, endDate: defaultEnd(period.startDate, period.allDay) }
		: period;
}

/**
 * `eventSchema()` plus the rule, for what is about to be saved.
 *
 * Not inside `eventSchema()` itself: that one also validates what is read
 * from Firestore, and a legacy event with only a start must keep showing
 * until migration 0001 completes it (`effective-end.ts` covers it meanwhile).
 */
export const writableEventSchema = () =>
	eventSchema()
		.refine((data) => !hasOnlyStart(data), {
			message: msg("An event with a start date needs an end date."),
			path: ["endDate"],
		})
		.refine(
			(data) => {
				const { kind, plannedAt, startDate, endDate } = data;
				// `multiDay` events never carry a planned day: every day of the
				// period is the plan.
				if (kind === "multiDay") return !plannedAt;
				// `window` needs a complete period to place the planned day in.
				if (!plannedAt) return true;
				if (!startDate || !endDate) return false;
				const start = localDay(startDate);
				const end = localDay(endDate);
				const day = localDay(plannedAt);
				return start <= day && day <= end;
			},
			{
				message: msg("The planned day must fall within the event's period."),
				path: ["plannedAt"],
			},
		)
		.refine(
			// ADR 0041: every day of a `multiDay` event counts, so no hours.
			({ kind, shifts, closedDays }) =>
				kind !== "multiDay" || (!shifts?.length && !closedDays?.length),
			{
				message: msg("A multi-day event cannot have opening hours."),
				path: ["kind"],
			},
		);
