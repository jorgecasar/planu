import type { PlanuEvent } from "./event.js";
import { effectiveKind } from "./event-plan.js";
import {
	DEFAULT_SORT,
	type GroupOptions,
	groupEvents,
	sameSortPreference,
} from "./sort-events.js";

/** How close the end of a period has to be to say it is ending (#777). */
export const ENDING_SOON_DAYS = 10;

export interface EndingSoon<T> {
	event: T;
	/** Whole calendar days to its last day: 0 is the last day itself. */
	daysLeft: number;
}

/** The home screen, in the order it answers "what do I have?" (#777). */
export interface HomeSections<T> {
	/** The next plan, shown first. */
	next?: T | undefined;
	/** `window` periods with no plan that close within `ENDING_SOON_DAYS`. */
	endingSoon: EndingSoon<T>[];
	/** The rest of what is coming or ongoing. */
	upcoming: T[];
	/** No date yet: the plans nobody has put a day to. */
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

/** A period spans more than one day: a show running for weeks, a fair. */
function isPeriod(event: PlanuEvent): boolean {
	const { startDate, endDate } = event;
	return !!startDate && !!endDate && daysLeft(endDate, startDate) > 0;
}

/** Only a `window` period with no plan yet can run out (ADR 0032). */
function canRunOut(event: PlanuEvent): boolean {
	return (
		isPeriod(event) && effectiveKind(event) === "window" && !event.plannedAt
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

/**
 * Splits the listing into the home screen's sections. `groupEvents` decides
 * what is past or undated, so the three views still agree on that. With the
 * default order the upcoming ones go by `nextOccurrence`; any other order the
 * person chose is kept as it is. «Next» is always the soonest plan from today
 * on: something that began on an earlier day is already under way, not next.
 */
export function homeSections<T extends PlanuEvent>(
	events: readonly T[],
	options: GroupOptions,
): HomeSections<T> {
	const { now } = options;
	const { upcoming, undated, past } = groupEvents(events, options);
	const endingSoon: EndingSoon<T>[] = [];
	const rest: T[] = [];

	for (const event of upcoming) {
		const left = event.endDate ? daysLeft(event.endDate, now) : Infinity;
		if (canRunOut(event) && left <= ENDING_SOON_DAYS) {
			endingSoon.push({ event, daysLeft: left });
		} else rest.push(event);
	}
	endingSoon.sort((a, b) => a.daysLeft - b.daysLeft);

	const byOccurrence = [...rest].sort(
		(a, b) => nextOccurrence(a, now) - nextOccurrence(b, now),
	);
	const today = startOfDay(now).getTime();
	const next = byOccurrence.find((event) => {
		const day = event.plannedAt ?? event.startDate ?? event.endDate;
		return (day?.getTime() ?? 0) >= today;
	});
	const ordered = sameSortPreference(options.sort ?? DEFAULT_SORT, DEFAULT_SORT)
		? byOccurrence
		: rest;

	return {
		next,
		endingSoon,
		upcoming: ordered.filter((event) => event !== next),
		undated,
		past,
	};
}
