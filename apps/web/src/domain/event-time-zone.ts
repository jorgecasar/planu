import { toDateFields } from "./date-fields.js";
import type { PlanuEvent } from "./event.js";
import { completeEnd } from "./event-period.js";
import { toInputDate, toInputTime } from "./format-dates.js";

/** IANA name of the zone this device writes its hours in. */
export function deviceTimeZone(): string {
	return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The dates and hours as written, to the minute the form works with. */
function writtenWhen(event: PlanuEvent): string {
	const { plannedAt } = event;
	return JSON.stringify([
		toDateFields(completeEnd(event)),
		toInputDate(plannedAt) + toInputTime(plannedAt),
	]);
}

/**
 * The zone a save carries (ADR 0049): this device's for a new plan or changed
 * dates and hours; otherwise the stored one, if any.
 */
export function timeZoneToSave(
	stored: PlanuEvent | undefined,
	next: PlanuEvent,
): Pick<PlanuEvent, "timeZone"> {
	if (!stored || writtenWhen(stored) !== writtenWhen(next)) {
		return { timeZone: deviceTimeZone() };
	}
	return stored.timeZone ? { timeZone: stored.timeZone } : {};
}
