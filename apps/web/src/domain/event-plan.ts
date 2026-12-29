/**
 * HU-920: pure helpers over an event's period and kind.
 *
 * They live in `domain/` because they depend on nothing: the editor shows the
 * kind question from `isMultiDaySpan`, and the calendar shows `plannedEnd`
 * when there is a plan. All date comparisons are local-day comparisons, so
 * they never depend on the runner's time zone.
 */

export type EventKind = "multiDay" | "window";

export type EventPlanInput = {
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	kind?: EventKind | undefined;
	plannedAt?: Date | null | undefined;
	plannedDurationMin?: number | undefined;
};

/** Default planned duration in minutes: two hours, only when there is a plan. */
export const DEFAULT_PLANNED_DURATION_MIN = 120;

function isValidDate(value: unknown): value is Date {
	return value instanceof Date && !Number.isNaN(value.getTime());
}

/** Whether the start and end fall on different local days. */
export function isMultiDaySpan(event: EventPlanInput): boolean {
	const { startDate, endDate } = event;
	if (!isValidDate(startDate) || !isValidDate(endDate)) return false;
	if (startDate.getTime() > endDate.getTime()) return false;
	return (
		startDate.getFullYear() !== endDate.getFullYear() ||
		startDate.getMonth() !== endDate.getMonth() ||
		startDate.getDate() !== endDate.getDate()
	);
}

/** A night out: it ends the next day, at an earlier hour than it started. */
function endsNextMorning({ startDate, endDate }: EventPlanInput): boolean {
	if (!isValidDate(startDate) || !isValidDate(endDate)) return false;
	const nextDay = new Date(startDate);
	nextDay.setDate(nextDay.getDate() + 1);
	const minutes = (date: Date) => date.getHours() * 60 + date.getMinutes();
	return (
		endDate.toDateString() === nextDay.toDateString() &&
		minutes(endDate) < minutes(startDate)
	);
}

/** Whether the period is more than what the editor calls "One day". */
export function spansSeveralDays(event: EventPlanInput): boolean {
	return isMultiDaySpan(event) && !endsNextMorning(event);
}

/** The explicit `kind`, or `window` when it is missing (ADR 0032). */
export function effectiveKind(event: EventPlanInput): EventKind {
	return event.kind ?? "window";
}

/** Whether the editor must ask "does it last all those days or any day?". */
export function needsKindQuestion(event: EventPlanInput): boolean {
	return isMultiDaySpan(event) && event.kind === undefined;
}

/** The end of the plan: `plannedAt` plus its duration (120 min by default). */
export function plannedEnd(event: EventPlanInput): Date | undefined {
	const { plannedAt, plannedDurationMin } = event;
	if (!isValidDate(plannedAt)) return undefined;
	const minutes = plannedDurationMin ?? DEFAULT_PLANNED_DURATION_MIN;
	return new Date(plannedAt.getTime() + minutes * 60 * 1000);
}
