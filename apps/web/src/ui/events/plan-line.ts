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
