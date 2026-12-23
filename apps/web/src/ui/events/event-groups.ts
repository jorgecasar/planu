import "@awesome.me/webawesome/dist/components/details/details.js";
import "./event-card.js";

import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	ENDING_SOON_DAYS,
	type HomeSections,
} from "../../domain/home-sections.js";
import { shouldRevealPast } from "../../domain/sort-events.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

const EMPTY: HomeSections<StoredEvent> = {
	endingSoon: [],
	upcoming: [],
	undated: [],
	past: [],
};

/** "Last day", "1 day left", "3 days left": `@lit/localize` has no plurals. */
function daysLeftNote(days: number): string {
	if (days === 0) return msg("Last day");
	return days === 1 ? msg("1 day left") : msg(str`${days} days left`);
}

/**
 * Paints the home screen's sections (#777): the next plan in full, then what
 * is ending, what is coming and what has no day yet, in compact cards.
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
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
		}

		.grid {
			display: grid;
			grid-template-columns: repeat(auto-fill, minmax(min(18rem, 100%), 1fr));
			gap: var(--wa-space-l);
			margin-block-start: var(--wa-space-l);
		}

		/* Several to a phone screen (#777): rows, not posters. */
		.grid.compact {
			gap: var(--wa-space-s);
			margin-block-start: var(--wa-space-s);
		}

		.group-title {
			margin-block: var(--wa-space-xl) 0;
			font-size: var(--wa-font-size-l);
		}

		/* The first one doesn't separate from the filter any more than the grid already does. */
		.group-title:first-of-type {
			margin-block-start: var(--wa-space-l);
		}

		/* One line on a phone (#801): the title keeps the whole text. */
		.group-help {
			margin: var(--wa-space-2xs) 0 0;
			color: var(--wa-color-text-quiet);
			font-size: var(--wa-font-size-s);
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		wa-details {
			margin-block-start: var(--wa-space-m);
		}
	`,
	];

	@property({ attribute: false }) sections: HomeSections<StoredEvent> = EMPTY;

	/**
	 * Whether a search or date range is set. Whoever holds the filters
	 * decides this; here it's only passed along to `shouldRevealPast`.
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
			? msg("Show 1 past event")
			: msg(str`Show ${count} past events`);
	}

	override render() {
		const { next, endingSoon, upcoming, undated } = this.sections;

		// Past events go last: the folded section is the last thing on the
		// page, and the undated ones stay in the middle so it stays that way.
		return html`
			${
				next
					? html`${this.#renderHeading(
							"next",
							msg("Next up"),
							msg("The soonest plan from today on."),
						)}
						<div class="grid">
							<planu-event-card .event=${next}></planu-event-card>
						</div>`
					: nothing
			}
			${this.#renderGroup(
				"ending",
				msg("Ending soon"),
				msg(str`Multi-day plans that end within ${ENDING_SOON_DAYS} days.`),
				endingSoon.map((item) => item.event),
				endingSoon.map((item) => daysLeftNote(item.daysLeft)),
			)}
			${this.#renderGroup(
				"upcoming",
				msg("Upcoming"),
				msg("Everything else that is coming or under way."),
				upcoming,
			)}
			${this.#renderGroup(
				"undated",
				msg(str`Not planned yet (${undated.length})`),
				msg("Plans that have no date yet."),
				undated,
			)}
			${this.#renderPast()}
		`;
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
	) {
		if (events.length === 0) return nothing;

		return html`
			${this.#renderHeading(id, title, help)}
			${this.#renderGrid(events, notes)}
		`;
	}

	/**
	 * The heading goes **outside** the `wa-details`, not in its `summary`
	 * slot.
	 *
	 * Putting it inside seems cleaner, and in a native `<details>` it would
	 * be, but `wa-details` marks its `<summary>` with `role="button"` and
	 * ARIA declares a button's children presentational: an `<h2>` there
	 * exists in the DOM and **not** in the accessibility tree, so heading
	 * navigation would still never reach the past events. Outside, the
	 * three groups have the same shape. Axe catches neither issue.
	 */
	#renderPast() {
		const { past, next, endingSoon, upcoming, undated } = this.sections;
		if (past.length === 0) return nothing;

		const open = shouldRevealPast({
			upcoming: upcoming.length + endingSoon.length + (next ? 1 : 0),
			undated: undated.length,
			past: past.length,
			narrowed: this.narrowed,
		});

		return html`
			${this.#renderHeading(
				"past",
				msg("Past"),
				msg("Plans whose date has already gone by."),
			)}
			<wa-details
				summary=${this.#pastSummary(past.length)}
				.open=${open}
			>
				${this.#renderGrid(past)}
			</wa-details>
		`;
	}

	#renderGrid(events: readonly StoredEvent[], notes: readonly string[] = []) {
		return html`<div class="grid compact">
			${events.map(
				(event, index) => html`<planu-event-card
					compact
					.event=${event}
					.note=${notes[index] ?? ""}
				></planu-event-card>`,
			)}
		</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-groups": PlanuEventGroups;
	}
}
