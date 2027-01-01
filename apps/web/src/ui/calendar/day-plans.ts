import "@awesome.me/webawesome/dist/components/button/button.js";
import { msg, str } from "@lit/localize";
import { html, nothing } from "lit";
import type { StoredEvent } from "../../domain/event.js";
import { formatEventTime } from "../../domain/format-dates.js";
import { eventPath } from "../auth/guard.js";
import { directionsUrl } from "../events/plan-line.js";
import { buildMonthGrid, dayKey } from "./month-grid.js";

/** The plans the grid marks on a day, by the grid's own rules. */
export function plansOn(
	events: readonly StoredEvent[],
	day: Date,
	locale: string,
): StoredEvent[] {
	const cells = buildMonthGrid(events, day, locale).weeks.flat();
	return cells.find((cell) => cell.key === dayKey(day))?.events ?? [];
}

/** Two forms: the whole sentence changes between singular and plural. */
export function planCount(count: number): string {
	return count === 1 ? msg("1 plan") : msg(str`${count} plans`);
}

/** «Thursday 31 · 5 plans», for the heading and the announcement. */
export function dayHeading(day: Date, count: number, locale: string): string {
	const weekday = new Intl.DateTimeFormat(locale, { weekday: "long" }).format(
		day,
	);
	return `${weekday} ${day.getDate()} · ${planCount(count)}`;
}

/** Client-side navigation unless the click asks for a new tab or window. */
function follow(
	event: MouseEvent,
	path: string,
	navigate: (path: string) => void,
): void {
	const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
	if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
	event.preventDefault();
	navigate(path);
}

/** The hour, only on the day the plan starts, and the way to the place. */
function planDetails(plan: StoredEvent, day: Date, locale: string) {
	const start = plan.startDate;
	const timed = !plan.allDay && start && dayKey(start) === dayKey(day);
	const time = timed ? formatEventTime(start, locale) : "";
	const location = plan.location?.trim();
	if (!time && !location) return nothing;
	const place = location
		? html`<a
				class="place"
				href=${directionsUrl(location)}
				target="_blank"
				rel="noopener noreferrer"
				>${location}</a
			>`
		: nothing;
	const separator = time && location ? " · " : "";
	return html`<span class="wa-caption-m">${time}${separator}${place}</span>`;
}

function renderRow(
	plan: StoredEvent,
	day: Date,
	locale: string,
	navigate: (path: string) => void,
) {
	const path = eventPath(plan.id);
	return html`<li class="wa-stack wa-gap-2xs">
		<a
			href=${path}
			@click=${(event: MouseEvent) => follow(event, path, navigate)}
			>${plan.title}</a
		>
		${planDetails(plan, day, locale)}
	</li>`;
}

export interface DayPlans {
	/** Unset when no day is chosen: only creating a plan is offered. */
	day: Date | undefined;
	plans: readonly StoredEvent[];
	locale: string;
	navigate: (path: string) => void;
	onCreate: () => void;
}

function renderList({ day, plans, locale, navigate }: DayPlans) {
	if (!day) return nothing;
	const rows = plans.map((plan) => renderRow(plan, day, locale, navigate));
	return html`
		<h2 class="day-heading wa-heading-m">
			${dayHeading(day, plans.length, locale)}
		</h2>
		${
			plans.length > 0
				? html`<ul class="plans wa-list-plain wa-stack wa-gap-s">
						${rows}
					</ul>`
				: html`<p class="plans">${msg("No plans on this day.")}</p>`
		}
	`;
}

/** The chosen day: its plans as links, and creating one pinned below. */
export function renderDayPlans(view: DayPlans) {
	const { day, onCreate } = view;
	return html`<div class="day-plans">
		${renderList(view)}
		<div class="create">
			<wa-button variant="brand" @click=${onCreate}>
				<span slot="start" class="plus" aria-hidden="true"></span>
				${day ? msg(str`Plan on day ${day.getDate()}`) : msg("New plan")}
			</wa-button>
		</div>
	</div>`;
}
