import "@awesome.me/webawesome/dist/components/details/details.js";
import "./event-card.js";

import { msg, str } from "@lit/localize";
import { html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { StoredEvent } from "../../domain/event.js";
import { dateBlockParts, formatEventDates } from "../../domain/format-dates.js";
import type {
	AnytimePlan,
	HomeSections,
	MonthGroup,
} from "../../domain/home-sections.js";
import { planTimeZone, shownTimeZone } from "../../domain/shown-time-zone.js";
import {
	shouldRevealIdeas,
	shouldRevealPast,
} from "../../domain/sort-events.js";
import { getLocale } from "../../i18n/localization.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { type DayGroup, groupByDay } from "./day-groups.js";
import styles from "./event-groups.css?inline";

const EMPTY: HomeSections<StoredEvent> = {
	byMonth: [],
	anytime: [],
	undated: [],
	past: [],
};

/** "Last day", "1 day left", "3 days left": `@lit/localize` has no plurals. */
function daysLeftNote(days: number): string {
	if (days === 0) return msg("Last day");
	return days === 1 ? msg("1 day left") : msg(str`${days} days left`);
}

/** When it opens, if it has not yet; else how long it has left. */
function anytimeNote({
	event,
	opensOn,
	daysLeft,
}: AnytimePlan<StoredEvent>): string {
	if (!opensOn) return daysLeftNote(daysLeft);
	const zone = planTimeZone(event);
	const day = formatEventDates(opensOn, opensOn, true, getLocale(), zone);
	return msg(str`Opens on ${day}`);
}

/** "December 2026", in the interface's language. */
function monthTitle(month: Date): string {
	return new Intl.DateTimeFormat(getLocale(), {
		month: "long",
		year: "numeric",
	}).format(month);
}

/** A section whose cards sit behind a `wa-details`. */
interface Fold {
	id: string;
	title: string;
	help: string;
	summary: string;
	open: boolean;
	events: readonly StoredEvent[];
}

/**
 * Paints the list's sections (ADR 0044): the next plan in full, then the dated
 * ones by month, the ones for whenever you like, the ideas and the past,
 * without descriptions.
 *
 * Lives apart from `events-view` on purpose: that one consumes `Firestore`
 * and `User` through context, so it can't be mounted in a test without
 * emulators, and the bug that prompted this review —the past-events fold
 * hiding every search result— slipped in exactly through that gap. Here
 * only already-resolved data comes in, and that's what turns grouping
 * into something with an oracle.
 */
@customElement("planu-event-groups")
export class PlanuEventGroups extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	@property({ attribute: false }) sections: HomeSections<StoredEvent> = EMPTY;

	/**
	 * Whether a search or date range is set. Whoever holds the filters
	 * decides this; here it's only passed along to the reveal rules.
	 */
	@property({ type: Boolean }) narrowed = false;

	/**
	 * The fold's label, with an actual singular.
	 *
	 * It used to say "Show 1 past events" in the most common case of all,
	 * and that isn't decoration: `wa-details` puts it in its
	 * `<summary role="button">`, so it's the control's **accessible name**.
	 * `@lit/localize` has no ICU plurals, so the conditional is the pattern.
	 */
	#pastSummary(count: number): string {
		return count === 1
			? msg("Show 1 past plan")
			: msg(str`Show ${count} past plans`);
	}

	#ideasSummary(count: number): string {
		return count === 1 ? msg("Show 1 idea") : msg(str`Show ${count} ideas`);
	}

	override render() {
		const { next, byMonth, anytime } = this.sections;

		// Past events go last: the folded section is the last thing on the page.
		return html`
			${next ? this.#renderNext(next) : nothing}
			${byMonth.map((group) => this.#renderMonth(group))}
			${this.#renderGroup(
				"anytime",
				msg("Go whenever you like"),
				msg("Open for several days, with no day chosen yet."),
				anytime.map((item) => item.event),
				anytime.map(anytimeNote),
			)}
			${this.#renderIdeas()} ${this.#renderPast()}
		`;
	}

	#renderNext(next: StoredEvent) {
		return html`<section class="next">
			${this.#renderHeading(
				"next",
				msg("Next up"),
				msg("The soonest plan from today on."),
			)}
			<div class="grid">
				<planu-event-card .event=${next}></planu-event-card>
			</div>
		</section>`;
	}

	#renderMonth({ month, events }: MonthGroup<StoredEvent>) {
		return this.#renderGroup(
			`month-${month.getFullYear()}-${month.getMonth() + 1}`,
			monthTitle(month),
			msg("Plans with a date this month."),
			events,
			[],
			"by-month",
		);
	}

	/** Cards in the dated and open sections: all but the ideas and the past. */
	get #upcomingCount(): number {
		const { next, byMonth, anytime } = this.sections;
		const dated = byMonth.reduce((sum, group) => sum + group.events.length, 0);
		return dated + anytime.length + (next ? 1 : 0);
	}

	#renderIdeas() {
		const { undated } = this.sections;
		if (undated.length === 0) return nothing;

		return this.#renderFold({
			id: "undated",
			title: msg("Ideas with no date"),
			help: msg("Plans that have no date yet."),
			summary: this.#ideasSummary(undated.length),
			open: shouldRevealIdeas({
				upcoming: this.#upcomingCount,
				narrowed: this.narrowed,
			}),
			events: undated,
		});
	}

	/**
	 * A group's heading and the line saying what goes in it (#801): visible,
	 * so it needs neither hover nor an icon to tap, and tied to the heading by
	 * `aria-describedby` so a screen reader hears it with the heading.
	 */
	#renderHeading(id: string, title: string, help: string) {
		return html`<h2 class="group-title" aria-describedby="${id}-help">
				${title}
			</h2>
			<p class="group-help" id="${id}-help" title=${help}>${help}</p>`;
	}

	#renderGroup(
		id: string,
		title: string,
		help: string,
		events: readonly StoredEvent[],
		notes: readonly string[] = [],
		className = id,
	) {
		if (events.length === 0) return nothing;

		return html`<section class=${className}>
			${this.#renderHeading(id, title, help)}
			${this.#renderGrid(events, notes)}
		</section>`;
	}

	#renderPast() {
		const { past, undated } = this.sections;
		if (past.length === 0) return nothing;

		return this.#renderFold({
			id: "past",
			title: msg("Past"),
			help: msg("Plans whose date has already gone by."),
			summary: this.#pastSummary(past.length),
			open: shouldRevealPast({
				upcoming: this.#upcomingCount,
				undated: undated.length,
				past: past.length,
				narrowed: this.narrowed,
			}),
			events: past,
		});
	}

	/**
	 * The heading goes **outside** the `wa-details`, not in its `summary`
	 * slot.
	 *
	 * Putting it inside seems cleaner, and in a native `<details>` it would
	 * be, but `wa-details` marks its `<summary>` with `role="button"` and
	 * ARIA declares a button's children presentational: an `<h2>` there
	 * exists in the DOM and **not** in the accessibility tree, so heading
	 * navigation would never reach the folded groups. Axe catches neither
	 * issue.
	 */
	#renderFold({ id, title, help, summary, open, events }: Fold) {
		return html`<section class=${id}>
			${this.#renderHeading(id, title, help)}
			<wa-details summary=${summary} .open=${open}>
				${this.#renderGrid(events)}
			</wa-details>
		</section>`;
	}

	/** One row per day: its date stays in sight while its cards scroll by. */
	#renderGrid(events: readonly StoredEvent[], notes: readonly string[] = []) {
		return html`<div class="grid">
			${groupByDay(events, notes).map((day) => this.#renderDay(day))}
		</div>`;
	}

	#renderDay({ date, items }: DayGroup) {
		const first = items[0]?.event;
		const zone = first && shownTimeZone(first);
		const parts = date && dateBlockParts(date, getLocale(), zone);
		// Hidden from assistive technology: each card reads its full period.
		return html`<div class="day-group">
			${
				parts
					? html`<span class="day-date" aria-hidden="true">
							<span class="day">${parts.day}</span>
							<span class="month">${parts.month}</span>
						</span>`
					: nothing
			}
			<div class="day-events">
				${items.map(
					({ event, note }) => html`<planu-event-card
						compact
						.datedOutside=${date !== null}
						.event=${event}
						.note=${note}
					></planu-event-card>`,
				)}
			</div>
		</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-groups": PlanuEventGroups;
	}
}
