import { effectiveEnd } from "./effective-end.js";
import type { PlanuEvent } from "./event.js";

/** The three piles the listing is split into. */
export type EventGroupName = "upcoming" | "undated" | "past";

export interface EventGroups<T> {
	upcoming: T[];
	undated: T[];
	past: T[];
}

/**
 * Undated means having **neither** of the two, exactly as `filterEvents`
 * understands it: there, such an event always passes the range filter
 * because there's nothing to compare it against. Here, for the same reason,
 * it can't be placed among the dated ones, so it goes to its own group.
 */
function isUndated(event: PlanuEvent): boolean {
	return !event.startDate && !event.endDate;
}

/**
 * The end that sorting goes by.
 *
 * An event may carry only one of the two, and `filterEvents` already solves
 * that case by making the end that's present stand in for both (`rangeEnd =
 * to ?? from`). The same criterion is repeated here instead of inventing
 * another one.
 */
const startOf = (event: PlanuEvent): Date | null =>
	event.startDate ?? event.endDate ?? null;

/**
 * Sorts by start date, soonest first, without touching the received array.
 *
 * Generic so nothing the caller attached to the event is lost on the way,
 * such as the `id` it carries from Firestore.
 *
 * Undated events go last and ties go by title. If the titles also match,
 * `Array#sort` is stable and preserves the input order.
 *
 * The `locale` is optional and exists for testing, just like in
 * `formatEventDates`: alphabetical order depends on the language — in
 * Swedish "å" sorts after "z", not near "a" — and in production it's left
 * to the browser's, which is what the user expects.
 */
export function sortEvents<T extends PlanuEvent>(
	events: readonly T[],
	locale?: string,
): T[] {
	const collator = new Intl.Collator(locale);
	// Not `Infinity`: `Infinity - Infinity` is `NaN`.
	const time = (event: T) => startOf(event)?.getTime() ?? Number.MAX_VALUE;

	return [...events].sort(
		(a, b) => time(a) - time(b) || collator.compare(a.title, b.title),
	);
}

/**
 * Which pile an event belongs to relative to a given instant.
 *
 * Past means having **finished** before `now`, not having started: a
 * three-day conference is still upcoming on the second day, and one with no
 * declared end is past once its day (all-day) or start + 2 h has gone by (see
 * `effectiveEnd`). The boundary is
 * inclusive, just like in `filterEvents`, so something that ends exactly at
 * `now` still counts as upcoming.
 *
 * This is the project's **only** definition of "past": it's used by the
 * card grid and — through `eventSpan`, which says the same
 * thing in a different shape — the monthly grid.
 */
export function groupOf(event: PlanuEvent, now: Date): EventGroupName {
	if (isUndated(event)) return "undated";

	const end = effectiveEnd(event);
	return end !== null && end.getTime() < now.getTime() ? "past" : "upcoming";
}

export interface GroupOptions {
	/**
	 * The instant that separates upcoming from past. It's injected on
	 * purpose: with `Date.now()` inside, this function couldn't be tested
	 * without depending on the clock of whoever runs the tests.
	 */
	now: Date;
	locale?: string | undefined;
}

/** Sorts first and splits afterward, so all three groups share one order. */
export function groupEvents<T extends PlanuEvent>(
	events: readonly T[],
	options: GroupOptions,
): EventGroups<T> {
	const { now, locale } = options;
	const groups: EventGroups<T> = { upcoming: [], undated: [], past: [] };

	for (const event of sortEvents(events, locale)) {
		groups[groupOf(event, now)].push(event);
	}

	return groups;
}

/** What's needed to decide whether the past fold opens. */
export interface PastDisclosure {
	upcoming: number;
	undated: number;
	past: number;
	/**
	 * The user has narrowed the listing on purpose: there's a search term or
	 * a date range. The chosen tray — all, mine, shared — doesn't count: it's
	 * a navigation mode, not a specific question, and when it leaves only
	 * past events, the first rule already covers it.
	 */
	narrowed: boolean;
}

/**
 * Whether the past group should come out open.
 *
 * Folded by default is still the right call — the past is something you
 * look up, not an agenda — but always folding it hides results the user
 * just asked for. With three already-finished events titled "April fair"
 * and a search for "fair", `filterEvents` returns three, so the "no event
 * matches" message is never reached and the screen ends up with a closed
 * accordion strip and **zero cards**. Same thing with the range set to a
 * month already past, where *all* the results fall inside the fold.
 *
 * Hence the two cases that open it:
 *
 * 1. **It's the only group with anything.** The alternative is an empty
 *    page that explains nothing.
 * 2. **The user has searched or filtered by dates.** Answering an explicit
 *    question with a closed drawer is not answering it.
 */
export function shouldRevealPast(counts: PastDisclosure): boolean {
	if (counts.past === 0) return false;
	if (counts.upcoming === 0 && counts.undated === 0) return true;
	return counts.narrowed;
}

/**
 * Whether the undated ideas come out unfolded: when nothing dated is left to
 * look at, or when the person asked for something specific.
 */
export function shouldRevealIdeas(counts: {
	upcoming: number;
	narrowed: boolean;
}): boolean {
	return counts.upcoming === 0 || counts.narrowed;
}
