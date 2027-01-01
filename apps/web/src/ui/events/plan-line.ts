import { msg, str } from "@lit/localize";
import { html, nothing } from "lit";
import type { StoredEvent } from "../../domain/event.js";
import { effectiveKind } from "../../domain/event-plan.js";
import { formatEventDates } from "../../domain/format-dates.js";
import {
	foreignTimeZone,
	shownTimeZone,
} from "../../domain/shown-time-zone.js";
import { getLocale } from "../../i18n/localization.js";

/** "Pacific Daylight Time": the zone's name at that instant, in `locale`. */
function timeZoneName(date: Date, timeZone: string, locale: string): string {
	const parts = new Intl.DateTimeFormat(locale, {
		timeZone,
		timeZoneName: "long",
	}).formatToParts(date);
	return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
}

/** The period in the plan's time, in the browser's date format. */
function planPeriod(event: StoredEvent): string {
	const { startDate, endDate, allDay } = event;
	const zone = shownTimeZone(event);
	return formatEventDates(startDate, endDate, allDay, undefined, zone);
}

/** The card's period, saying so when it is another zone's time. */
export function renderCardPeriod(event: StoredEvent) {
	return html`<span>${planPeriod(event)}</span>
		${
			foreignTimeZone(event)
				? html`<span>${msg("Time in another time zone")}</span>`
				: nothing
		}`;
}

/** The page's period, with the zone's name and the viewer's own time. */
export function renderPagePeriod(event: StoredEvent) {
	const { startDate, endDate, allDay } = event;
	const period = html`<span>${planPeriod(event)}</span>`;
	const zone = foreignTimeZone(event);
	const { plannedAt } = event;
	const date = startDate ?? endDate ?? plannedAt;
	if (!zone || !date) return period;
	const name = timeZoneName(date, zone, getLocale());
	// Whole days are the same everywhere: only the chosen hour moves. A single
	// date is written bare, without "Starts" or "Ends".
	const own =
		allDay && plannedAt
			? formatEventDates(plannedAt, plannedAt, false)
			: formatEventDates(startDate ?? endDate, endDate ?? startDate, allDay);
	return html`${period}
		<span>${msg(str`Plan time zone: ${name}`)}</span>
		<span>${msg(str`Your time: ${own}`)}</span>`;
}

/** The concrete plan of a window event, on its own line apart from the period. */
export function renderPlanLine(event: StoredEvent) {
	const { plannedAt } = event;
	if (!plannedAt || effectiveKind(event) !== "window") return nothing;
	const zone = foreignTimeZone(event);
	const when = formatEventDates(plannedAt, plannedAt, false, undefined, zone);
	return html`<span data-plan>${msg(str`Plan: ${when}`)}</span>`;
}

export function directionsUrl(location: string): string {
	const query = encodeURIComponent(location);
	return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

/** Where it is, with the way there. */
export function renderLocation({ location }: StoredEvent) {
	if (!location) return nothing;
	return html`<span>${location}</span>
		<span><a
				href=${directionsUrl(location)}
				target="_blank"
				rel="noopener noreferrer"
			>${msg("Get directions")}</a></span>`;
}
