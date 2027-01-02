// The date as the protagonist of «Next up» (HU-1456).
import { msg, str } from "@lit/localize";
import { html, nothing } from "lit";
import { daysUntil } from "../../domain/days-until.js";
import type { StoredEvent } from "../../domain/event.js";
import { formatEventTime } from "../../domain/format-dates.js";
import {
	dayKey,
	foreignTimeZone,
	shownTimeZone,
} from "../../domain/shown-time-zone.js";
import { getLocale } from "../../i18n/localization.js";
import { renderCardPeriod } from "./plan-line.js";

function datePart(
	date: Date,
	options: Intl.DateTimeFormatOptions,
	timeZone: string | undefined,
): string {
	const zoned = timeZone ? { ...options, timeZone } : options;
	return new Intl.DateTimeFormat(getLocale(), zoned).format(date);
}

/** Started on an earlier day and not over yet. */
function isUnderWay(event: StoredEvent, now: Date): boolean {
	const { startDate, endDate } = event;
	if (!startDate || !endDate) return false;
	const zone = shownTimeZone(event);
	return (
		daysUntil(startDate, now, zone) < 0 && daysUntil(endDate, now, zone) >= 0
	);
}

/** Empty for a day gone by: «Next up» has no word for it. */
function dayWord(days: number): string {
	if (days < 0) return "";
	if (days === 0) return msg("Today");
	return days === 1 ? msg("Tomorrow") : msg(str`In ${days} days`);
}

function relativeText(event: StoredEvent, date: Date, now: Date): string {
	if (isUnderWay(event, now)) return msg("Today");
	const { startDate, allDay } = event;
	const zone = shownTimeZone(event);
	const time =
		!allDay && startDate ? formatEventTime(startDate, getLocale(), zone) : "";
	return [dayWord(daysUntil(date, now, zone)), time]
		.filter(Boolean)
		.join(" · ");
}

/** «Tomorrow · 19:00»: how far off it is, and the hour if it has one. */
export function renderRelativeLine(event: StoredEvent, now: Date) {
	const date = event.startDate ?? event.endDate;
	const text = date ? relativeText(event, date, now) : "";
	return text ? html`<p class="relative">${text}</p>` : nothing;
}

/** Weekday and number of its first day, in display size. */
export function renderDisplayDate(event: StoredEvent) {
	const date = event.startDate ?? event.endDate;
	if (!date) return nothing;
	const zone = shownTimeZone(event);
	return html`<p class="display-date">
		<span class="weekday">${datePart(date, { weekday: "long" }, zone)}</span>
		<span class="day-number">${datePart(date, { day: "numeric" }, zone)}</span>
	</p>`;
}

/** The month of the first day; the year only when it is not the current one. */
function monthLabel(event: StoredEvent, now: Date): string {
	const date = event.startDate ?? event.endDate;
	if (!date) return "";
	const zone = shownTimeZone(event);
	const otherYear = dayKey(date, zone).slice(0, 4) !== dayKey(now).slice(0, 4);
	const year = otherYear ? ({ year: "numeric" } as const) : {};
	return datePart(date, { month: "long", ...year }, zone);
}

/** The place and the month. */
export function renderWhere(event: StoredEvent, now: Date) {
	const text = [event.location, monthLabel(event, now)]
		.filter(Boolean)
		.join(" · ");
	return text ? html`<p class="where">${text}</p>` : nothing;
}

/**
 * The whole period, unless the display date already says it: one day with a
 * start. Without a start, the period says that the date is its end.
 */
export function renderRange(event: StoredEvent) {
	const { startDate, endDate } = event;
	const zone = shownTimeZone(event);
	const oneDay =
		startDate &&
		(!endDate || dayKey(startDate, zone) === dayKey(endDate, zone));
	if (!oneDay) return renderCardPeriod(event);
	return foreignTimeZone(event)
		? html`<span>${msg("Time in another time zone")}</span>`
		: nothing;
}
