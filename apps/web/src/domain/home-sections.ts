import type { PlanuEvent } from "./event.js";
import { effectiveKind, spansSeveralDays } from "./event-plan.js";
import { dayKey, shownTimeZone } from "./shown-time-zone.js";
import { type GroupOptions, groupEvents } from "./sort-events.js";

export interface MonthGroup<T> {
	/** First day of the month. */
	month: Date;
	events: T[];
}

export interface AnytimePlan<T> {
	event: T;
	/** Whole calendar days to its last day: 0 is the last day itself. */
	daysLeft: number;
	/** Its first day, only while that is still ahead. */
	opensOn?: Date | undefined;
}

/** The plans list, grouped by what the person can do (ADR 0044). */
export interface HomeSections<T> {
	/** The next dated plan, shown first. */
	next?: T | undefined;
	/** The other dated plans, month by month. */
	byMonth: MonthGroup<T>[];
	/** Open periods with no chosen day, what ends first goes first. */
	anytime: AnytimePlan<T>[];
	/** Ideas nobody has put a date to. */
	undated: T[];
	past: T[];
}

const startOfDay = (date: Date) =>
	new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Calendar days from `now`'s day to `end`'s: hours and DST do not count. */
export function daysLeft(end: Date, now: Date): number {
	const ms = startOfDay(end).getTime() - startOfDay(now).getTime();
	return Math.round(ms / 86_400_000);
}

/** A `window` period with no day chosen: any of its days will do (ADR 0032). */
function isAnytime(event: PlanuEvent): boolean {
	return (
		spansSeveralDays(event) &&
		effectiveKind(event) === "window" &&
		!event.plannedAt
	);
}

/**
 * When the event next matters: its plan if it has one. Else its start while it
 * is ahead; once it has begun, its end, the moment it can still be missed. An
 * event with no end keeps its start.
 */
function nextOccurrence(event: PlanuEvent, now: Date): number {
	if (event.plannedAt) return event.plannedAt.getTime();
	const start = event.startDate ?? event.endDate;
	const relevant =
		start && start.getTime() < now.getTime() ? (event.endDate ?? start) : start;
	return relevant?.getTime() ?? 0;
}

/** Something that began on an earlier day is already under way, not next. */
function findNext<T extends PlanuEvent>(
	byOccurrence: readonly T[],
	now: Date,
): T | undefined {
	const today = startOfDay(now).getTime();
	return byOccurrence.find((event) => {
		const day = event.plannedAt ?? event.startDate ?? event.endDate;
		return (day?.getTime() ?? 0) >= today;
	});
}

/**
 * Months in calendar order; inside each one the events keep their order. A
 * planned day already gone by files under the current month.
 */
function groupByMonth<T extends PlanuEvent>(
	events: readonly T[],
	now: Date,
): MonthGroup<T>[] {
	const months = new Map<number, T[]>();
	for (const event of events) {
		const occurrence = new Date(nextOccurrence(event, now));
		// A day ahead is filed as the plan writes it; today is the viewer's.
		const key =
			occurrence > now ? dayKey(occurrence, shownTimeZone(event)) : dayKey(now);
		const time = new Date(
			Number(key.slice(0, 4)),
			Number(key.slice(5, 7)) - 1,
		).getTime();
		months.set(time, [...(months.get(time) ?? []), event]);
	}
	return [...months]
		.sort(([a], [b]) => a - b)
		.map(([time, group]) => ({ month: new Date(time), events: group }));
}

function toAnytime<T extends PlanuEvent>(
	events: readonly T[],
	now: Date,
): AnytimePlan<T>[] {
	return events
		.map((event) => ({
			event,
			daysLeft: daysLeft(event.endDate ?? now, now),
			// The opening day already counts as open.
			opensOn:
				event.startDate && daysLeft(event.startDate, now) > 0
					? event.startDate
					: undefined,
		}))
		.sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * Splits the listing into its sections. `groupEvents` decides what is past or
 * undated, so both views agree on that. The dated plans go by
 * `nextOccurrence`.
 */
export function homeSections<T extends PlanuEvent>(
	events: readonly T[],
	options: GroupOptions,
): HomeSections<T> {
	const { now } = options;
	const { upcoming, undated, past } = groupEvents(events, options);
	const dated = upcoming.filter((event) => !isAnytime(event));
	const byOccurrence = [...dated].sort(
		(a, b) => nextOccurrence(a, now) - nextOccurrence(b, now),
	);
	const next = findNext(byOccurrence, now);

	return {
		next,
		byMonth: groupByMonth(
			byOccurrence.filter((event) => event !== next),
			now,
		),
		anytime: toAnytime(upcoming.filter(isAnytime), now),
		undated,
		past,
	};
}
