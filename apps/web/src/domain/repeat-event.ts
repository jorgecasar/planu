import type { PlanuEvent } from "./event.js";

/**
 * What a repeated plan starts from: what it is about and when the place opens.
 * Dates, the planned day, the cover, the owner and the guests stay empty, so
 * the copy is a new private plan of whoever repeats it.
 */
export function repeatEventDraft(source: PlanuEvent): Partial<PlanuEvent> {
	const {
		title,
		description,
		location,
		infoUrl,
		tags,
		kind,
		plannedDurationMin,
		shifts,
		closedDays,
	} = source;
	// Cloned: editing the copy must never reach the original.
	return structuredClone({
		title,
		description,
		location,
		infoUrl,
		tags,
		kind,
		plannedDurationMin,
		shifts,
		closedDays,
	});
}
