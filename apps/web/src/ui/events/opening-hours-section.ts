import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import type { StoredEvent } from "../../domain/event.js";
import {
	formatEventDates,
	formatEventTime,
} from "../../domain/format-dates.js";
import type { Shift } from "../../domain/opening-hours.js";
import { getLocale } from "../../i18n/localization.js";

/** `opens`/`closes` are "HH:mm": any day serves to format them. */
function formatClock(time: string, locale: string): string {
	const [hours, minutes] = time.split(":").map(Number);
	return formatEventTime(new Date(2000, 0, 1, hours, minutes), locale);
}

/** Monday first; 2023-01-01 was a Sunday, so day `1 + n` is weekday `n`. */
function formatWeekdays(weekdays: readonly number[], locale: string): string {
	const format = new Intl.DateTimeFormat(locale, { weekday: "short" });
	return [...weekdays]
		.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
		.map((day) => format.format(new Date(2023, 0, 1 + day)))
		.join(", ");
}

function renderShift(shift: Shift, locale: string) {
	const period = formatEventDates(shift.startDate, shift.endDate, true, locale);
	const opens = formatClock(shift.opens, locale);
	const closes = formatClock(shift.closes, locale);
	return html`<li>
		<div>${period}</div>
		<div>${formatWeekdays(shift.weekdays, locale)} · ${opens} – ${closes}</div>
	</li>`;
}

function renderClosedDays(closedDays: readonly Date[], locale: string) {
	if (closedDays.length === 0) return nothing;
	return html`<h4>${msg("Closed days")}</h4>
		<ul class="wa-list-plain">
			${closedDays.map((day) => html`<li>${formatEventDates(day, day, true, locale)}</li>`)}
		</ul>`;
}

/** Shifts and closed days of a period event; `multiDay` ones have none. */
export function renderOpeningHours(event: StoredEvent) {
	const { kind, shifts = [], closedDays = [] } = event;
	if (kind === "multiDay" || shifts.length + closedDays.length === 0) {
		return nothing;
	}
	const locale = getLocale();
	return html`<section data-opening-hours>
		<h3>${msg("Opening hours")}</h3>
		<ul class="wa-list-plain wa-stack wa-gap-xs">
			${shifts.map((shift) => renderShift(shift, locale))}
		</ul>
		${renderClosedDays(closedDays, locale)}
	</section>`;
}
