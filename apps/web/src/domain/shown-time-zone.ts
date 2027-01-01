// Apart from `event-time-zone`, which the save path loads: this one only
// travels with the views that show a plan's dates.
import type { PlanuEvent } from "./event.js";
import { effectiveKind } from "./event-plan.js";
import { toInputDate } from "./format-dates.js";
import { isIanaTimeZone } from "./notification-settings.js";

type ZonedEvent = Pick<
	PlanuEvent,
	"timeZone" | "allDay" | "startDate" | "endDate" | "kind" | "plannedAt"
>;

/** The stored zone; a name `Intl` does not know counts as none. */
export function planTimeZone({
	timeZone,
}: Pick<PlanuEvent, "timeZone">): string | undefined {
	return timeZone && isIanaTimeZone(timeZone) ? timeZone : undefined;
}

function wallClock(date: Date, timeZone?: string): string {
	return new Intl.DateTimeFormat("en-US", {
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		...(timeZone ? { timeZone } : {}),
	}).format(date);
}

/** The plan's zone, when its hours read differently where the viewer is. */
export function foreignTimeZone(event: ZonedEvent): string | undefined {
	const zone = planTimeZone(event);
	if (!zone) return undefined;
	// The chosen day of a window plan has an hour even when its period is whole days.
	const chosen = effectiveKind(event) === "window" ? event.plannedAt : null;
	const hours = event.allDay ? [] : [event.startDate, event.endDate];
	const differs = [...hours, chosen].some(
		(date) => date && wallClock(date, zone) !== wallClock(date),
	);
	return differs ? zone : undefined;
}

/**
 * The zone to show the plan's dates in (ADR 0049): its own for whole days,
 * which are the same everywhere, and for hours that differ from the viewer's.
 */
export function shownTimeZone(event: ZonedEvent): string | undefined {
	return event.allDay ? planTimeZone(event) : foreignTimeZone(event);
}

/** The YYYY-MM-DD of `date` in that zone; with none, in the viewer's. */
export function dayKey(date: Date, timeZone?: string): string {
	if (!timeZone) return toInputDate(date);
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(date);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((part) => part.type === type)?.value ?? "";
	return `${get("year")}-${get("month")}-${get("day")}`;
}
