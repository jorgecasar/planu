import { msg, str } from "@lit/localize";
import { html, nothing } from "lit";
import type { StoredEvent } from "../../domain/event.js";
import { effectiveKind } from "../../domain/event-plan.js";
import { formatEventDates } from "../../domain/format-dates.js";

/** The concrete plan of a window event, on its own line apart from the period. */
export function renderPlanLine(event: StoredEvent) {
	const { plannedAt } = event;
	if (!plannedAt || effectiveKind(event) !== "window") return nothing;
	const when = formatEventDates(plannedAt, plannedAt, false);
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
