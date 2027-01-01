import { effectiveEnd } from "./effective-end.js";
import type { PlanuEvent } from "./event.js";

export interface DateRange {
	from?: Date | null | undefined;
	to?: Date | null | undefined;
}

/**
 * Lowercases and strips accents so "cafe" finds "Café". Spanish users often
 * type without them. Applied to both the term and the text searched.
 */
function fold(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Matches if the (already folded) term appears in any free-text field of the
 * event: title, description, location or any tag.
 */
function matchesSearch(event: PlanuEvent, term: string): boolean {
	if (term === "") return true;
	const fields = [
		event.title,
		event.description,
		event.location,
		...event.tags,
	];
	return fields.some(
		(field) => field !== undefined && fold(field).includes(term),
	);
}

/**
 * Overlap between the event and the range, with inclusive criteria.
 *
 * Two rules inherited from the prototype that aren't obvious:
 * - An event **without dates** always passes the filter. The alternative —
 *   hiding it — would make events the user does want to see disappear.
 * - With only one end of the range, that end stands in for both, so
 *   filtering by a single day looks for events active on that day, not ones
 *   that start on it.
 */
function matchesRange(event: PlanuEvent, range: DateRange): boolean {
	const { from, to } = range;
	if (!from && !to) return true;

	const start = event.startDate ?? null;
	const end = effectiveEnd(event);
	if (!start && !end) return true;

	const rangeStart = from ?? to;
	const rangeEnd = to ?? from;
	if (!rangeStart || !rangeEnd) return true;

	if (start && !end) return start <= rangeEnd;
	if (!start && end) return end >= rangeStart;
	if (start && end) return start <= rangeEnd && end >= rangeStart;

	return false;
}

/**
 * Whose events to show.
 *
 * Now that an event can have guests, the listing mixes your own with what
 * other people shared, and the two need separating.
 */
export type OwnershipFilter = "all" | "mine" | "shared";

/**
 * Ownership is decided by `userId` alone. Roles need not be consulted: in
 * someone else's event you are a guest by definition, and with an empty uid —
 * a session not yet resolved — nothing counts as yours, which is the safe way
 * round.
 */
function matchesOwnership(
	event: PlanuEvent,
	uid: string,
	ownership: OwnershipFilter,
): boolean {
	if (ownership === "all") return true;

	const isOwner = uid !== "" && event.userId === uid;
	return ownership === "mine" ? isOwner : !isOwner;
}

/**
 * All the selected tags must be on the event: they're combined with **AND**,
 * not **OR** (F6).
 *
 * With **OR**, adding a tag to the filter widens the result, which makes the
 * filter useless as soon as the user has a handful. With **AND**, each tag
 * added narrows it down, which is what's expected of a filter.
 *
 * The selected ones are assumed to be normalized: they come from the ones the
 * user already uses, not from typed text.
 */
function matchesTags(event: PlanuEvent, selected: readonly string[]): boolean {
	if (selected.length === 0) return true;
	return selected.every((tag) => event.tags.includes(tag));
}

export interface EventFilters extends DateRange {
	searchTerm?: string;
	ownership?: OwnershipFilter;
	/** Who is looking. Without it, "mine" means nothing. */
	uid?: string;
	/** Combined with AND: an event must carry all of them. */
	tags?: readonly string[];
}

/**
 * Filters by text, by date range, by ownership and by tag. The criteria add
 * up: all four must hold.
 *
 * Generic so nothing the caller attached to the event is lost on the way, such
 * as the `id` it carries from Firestore.
 */
export function filterEvents<T extends PlanuEvent>(
	events: readonly T[],
	searchTerm = "",
	range: DateRange = {},
	ownership: OwnershipFilter = "all",
	uid = "",
	tags: readonly string[] = [],
): T[] {
	const term = fold(searchTerm.trim());
	return events.filter(
		(event) =>
			matchesSearch(event, term) &&
			matchesRange(event, range) &&
			matchesOwnership(event, uid, ownership) &&
			matchesTags(event, tags),
	);
}

/**
 * Whether the user has asked for something specific, as opposed to just
 * browsing.
 *
 * It used to live duplicated in the view, and the two copies **disagreed**:
 * one counted tags and the other didn't, so filtering by the tag "music" and
 * searching for "music" — same intent, same results — behaved differently.
 * It lives here because it's a rule, not markup, and here it can be tested.
 *
 * The chosen tray (all / mine / shared) is left out on purpose: it's a way of
 * navigating, not a query.
 */
export function isNarrowed(filters: EventFilters): boolean {
	return (
		(filters.searchTerm ?? "") !== "" ||
		Boolean(filters.from) ||
		Boolean(filters.to) ||
		(filters.tags?.length ?? 0) > 0
	);
}

export interface DrawerFilters {
	ownership?: OwnershipFilter;
	/** A date preset such as «This weekend»; it replaces both ends. */
	preset?: unknown;
	/** Only whether each end is set matters, so any truthy value counts. */
	from?: unknown;
	to?: unknown;
	tags?: readonly string[];
}

/**
 * How many filters are active behind the «Filters» button, the `n` it shows.
 *
 * Search is left out: it stays in sight, so counting it would announce a
 * filter the user can already see. Each tag counts on its own because each
 * one narrows the list further (they combine with AND). A time without its
 * date does nothing, and the caller only passes the date.
 */
export function countDrawerFilters(filters: DrawerFilters): number {
	const dates = filters.preset
		? 1
		: Number(Boolean(filters.from)) + Number(Boolean(filters.to));
	return (
		(filters.ownership !== undefined && filters.ownership !== "all" ? 1 : 0) +
		dates +
		(filters.tags?.length ?? 0)
	);
}
