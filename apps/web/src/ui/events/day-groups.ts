import type { StoredEvent } from "../../domain/event.js";
import { dayKey, shownTimeZone } from "../../domain/shown-time-zone.js";

export interface DayItem {
	readonly event: StoredEvent;
	readonly note: string;
}

export interface DayGroup {
	/** The day the group is filed under; `null` for events with no date. */
	readonly date: Date | null;
	readonly items: DayItem[];
}

/**
 * Consecutive events of one day, in the order they arrive: grouping never
 * reorders, so the chosen sort still holds. A day is the start date, or the
 * end date when that is all there is, in the viewer's time zone.
 */
export function groupByDay(
	events: readonly StoredEvent[],
	notes: readonly string[] = [],
): DayGroup[] {
	const groups: DayGroup[] = [];
	let lastKey: string | undefined;
	for (const [index, event] of events.entries()) {
		const date = event.startDate ?? event.endDate ?? null;
		const key = date ? dayKey(date, shownTimeZone(event)) : "";
		// Undated events share no day: each takes its own place in the grid.
		if (!date || key !== lastKey) groups.push({ date, items: [] });
		lastKey = key;
		groups.at(-1)?.items.push({ event, note: notes[index] ?? "" });
	}
	return groups;
}
