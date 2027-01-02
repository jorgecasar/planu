import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";
import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import { focusPosition } from "../../domain/cover-focus.js";
import type { StoredEvent } from "../../domain/event.js";
import { dateBlockParts } from "../../domain/format-dates.js";
import { dayKey, shownTimeZone } from "../../domain/shown-time-zone.js";
import { tagHue } from "../../domain/tags.js";
import { getLocale } from "../../i18n/localization.js";
import { eventPath } from "../auth/guard.js";
import { roleFor } from "../sharing/permissions.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import dateBlockStyles from "./event-card-date-block.css?inline";
import layoutStyles from "./event-card-layout.css?inline";
import nextStyles from "./event-card-next.css?inline";
import {
	renderDisplayDate,
	renderRange,
	renderRelativeLine,
	renderWhere,
} from "./next-plan.js";
import { renderCardPeriod, renderPlanLine } from "./plan-line.js";
import { tagChipStyles } from "./tag-styles.js";

/** The card whose page was opened last, to take the focus back to it. */
let returnFocusTo: string | undefined;

/** Card for an event: it opens the event's page, where its actions live. */
@customElement("planu-event-card")
export class PlanuEventCard extends LitElement {
	// The title is an h3, not an h2: since T19 the card always lives inside a
	// group, and that group has an h2 with its own name. With h2 here, the event
	// would end up as a *sibling* of its group (h1 → h2 Upcoming → h2 Concert),
	// and navigating by headings gave no structure at all. Headings cross the
	// shadow DOM boundary, so the level is counted across components, not within
	// each one. (Out here, so the comment does not ship in the bundle.)
	static override styles = [
		webAwesomeStyles,
		tagChipStyles,
		unsafeCSS(dateBlockStyles),
		css`
		/* A column, so the card fills the height its grid row gives the host. */
		:host {
			display: flex;
			flex-direction: column;
		}

		h3 {
			margin: 0;
			font-size: var(--wa-font-size-l);
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			overflow: hidden;
			overflow-wrap: break-word;
		}

		img {
			display: block;
			inline-size: 100%;
			aspect-ratio: 16 / 7;
			object-fit: cover;
		}

		/* Stands in for a cover that cannot be loaded (offline, no kept copy). */
		.cover-placeholder {
			inline-size: 100%;
			aspect-ratio: 16 / 7;
			background: var(--wa-color-neutral-fill-quiet);
		}

		:host(:not([compact])) :is(img, .cover-placeholder) {
			aspect-ratio: 16 / 9;
		}

		p {
			margin: 0 0 var(--wa-space-s);
		}

		/* The card leads with when, then what (GH-188). */
		.heading {
			display: flex;
			align-items: flex-start;
			gap: var(--wa-space-s);
		}

		.title-block {
			flex: 1;
			min-inline-size: 0;
		}

		.note {
			color: var(--wa-color-warning-on-quiet);
			font-weight: var(--wa-font-weight-semibold);
		}

		`,
		// Last, so its rules win over the narrow layout above.
		unsafeCSS(layoutStyles),
		unsafeCSS(nextStyles),
	];

	@property({ attribute: false }) event!: StoredEvent;

	/** Every card but «Next up», which drops the box and leads with the date. */
	@property({ type: Boolean, reflect: true }) compact = false;

	/** The date is already shown around the card, so its date block is omitted. */
	@property({ type: Boolean }) datedOutside = false;

	/** A line of status under the dates, such as "3 days left" (#777). */
	@property({ attribute: false }) note = "";

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	/** The cover URL that failed to load; a new URL is tried again. */
	@state() private failedCover = "";

	/** With no session there are no permissions; `roleFor` returns `null`. */
	get #uid(): string {
		return this.user?.uid ?? "";
	}

	/**
	 * Whose event this is, when it is not the viewer's.
	 *
	 * Without it, a shared event looks like your own.
	 */
	#renderRoleBadge() {
		const role = roleFor(this.event, this.#uid);
		if (role === "owner" || role === null) return nothing;

		return html`<wa-badge variant="neutral">
			${role === "editor" ? msg("Shared: you can edit") : msg("Shared: view only")}
		</wa-badge>`;
	}

	/**
	 * Day and month first, so a list of cards scans by date (GH-188). Hidden
	 * from assistive technology: the full period is read after the title.
	 */
	#renderDateBlock() {
		const { startDate, endDate } = this.event;
		if (!startDate) return this.#renderNoStartBlock(endDate);

		// The same zone as the period below, so both name the same days.
		const zone = shownTimeZone(this.event);
		if (endDate && dayKey(startDate, zone) !== dayKey(endDate, zone)) {
			return this.#renderRangeBlock(startDate, endDate, zone);
		}
		const { day, month } = dateBlockParts(startDate, getLocale(), zone);
		return html`<span class="date-block" aria-hidden="true">
			<span class="day">${day}</span>
			<span class="month">${month}</span>
		</span>`;
	}

	#renderNoStartBlock(endDate: Date | null | undefined) {
		if (!endDate) {
			return html`<span class="date-block is-undated" aria-hidden="true">
				${msg("No date")}
			</span>`;
		}
		const zone = shownTimeZone(this.event);
		const { day, month } = dateBlockParts(endDate, getLocale(), zone);
		return html`<span class="date-block is-end-only" aria-hidden="true">
			<span class="until">${msg("Until")}</span>
			<span class="day">${day}</span>
			<span class="month">${month}</span>
		</span>`;
	}

	/** «12–15 Jun» within a month; otherwise each end with its own month. */
	#renderRangeBlock(startDate: Date, endDate: Date, zone: string | undefined) {
		const start = dateBlockParts(startDate, getLocale(), zone);
		const end = dateBlockParts(endDate, getLocale(), zone);
		const sameMonth =
			dayKey(startDate, zone).slice(0, 7) === dayKey(endDate, zone).slice(0, 7);
		const content = sameMonth
			? html`<span class="day">${start.day}–${end.day}</span>
				<span class="month">${start.month}</span>`
			: [start, end].map(
					({ day, month }) => html`<span class="end">
						<span class="day">${day}</span>
						<span class="month">${month}</span>
					</span> `,
				);
		return html`<span class="date-block is-range" aria-hidden="true">
			${content}
		</span>`;
	}

	/** Why the hash only decides the hue, in `tag-styles.ts`. */
	#renderTags() {
		const { tags } = this.event;
		if (tags.length === 0) return nothing;

		return html`<ul class="wa-list-plain tags" aria-label=${msg("Tags")}>
			${tags.map(
				(tag) => html`<li>
					<wa-tag
						size="s"
						style=${`--hue: ${tagHue(tag)}`}
					>${tag}</wa-tag>
				</li>`,
			)}
		</ul>`;
	}

	/** A compact card hands its cover to the `wa-card` media slot. */
	#renderCover() {
		const { imageUrl } = this.event;
		if (!imageUrl) return nothing;
		const slot = this.compact ? "media" : "";
		// Offline with no kept copy the image fails: a neutral block, not the
		// browser's broken-image icon.
		if (imageUrl === this.failedCover) {
			return html`<div
				slot=${slot}
				class="cover-placeholder"
				aria-hidden="true"
			></div>`;
		}
		return html`<img
			slot=${slot}
			src=${imageUrl}
			style=${styleMap({ objectPosition: focusPosition(this.event.coverFocus) })}
			alt=""
			loading="lazy"
			decoding="async"
			@error=${() => {
				this.failedCover = imageUrl;
			}}
		/>`;
	}

	#renderTitle() {
		const { id, title } = this.event;
		return html`<h3><a class="open" href=${eventPath(id)} @click=${this.#onOpen}>${title}</a></h3>`;
	}

	#renderNote() {
		return this.note ? html`<span class="note">${this.note}</span>` : nothing;
	}

	#renderExtras() {
		return html`<div class="extras wa-cluster wa-gap-xs">
			${this.#renderRoleBadge()}
		</div>`;
	}

	#renderCompact() {
		const { event } = this;
		return html`<wa-card class=${event.imageUrl ? "has-cover" : ""}>
			${this.#renderCover()}

			<div class="heading">
				${this.datedOutside ? nothing : this.#renderDateBlock()}
				<div class="title-block">${this.#renderTitle()}</div>
			</div>

			<div class="meta">
				${renderCardPeriod(event)}
				${renderPlanLine(event)}
				${event.location ? html`<span class="location">${event.location}</span>` : nothing}
				${this.#renderNote()}
			</div>
			${this.#renderTags()} ${this.#renderExtras()}
		</wa-card>`;
	}

	/** «Next up»: no card box, the date leads (HU-1456). */
	#renderNext() {
		const { event } = this;
		const now = new Date();
		return html`<div class="next-plan">
			${this.#renderCover()}
			${renderRelativeLine(event, now)}
			${renderDisplayDate(event)}
			${this.#renderTitle()}
			${renderWhere(event, now)}
			<div class="meta">
				${renderRange(event)}
				${renderPlanLine(event)}
				${this.#renderNote()}
			</div>
			${this.#renderExtras()}
		</div>`;
	}

	override render() {
		return this.compact ? this.#renderCompact() : this.#renderNext();
	}

	/**
	 * Back from the page it opened, the keyboard returns to this card's link.
	 * After a frame: the shell moves the focus to `main` as it lands.
	 */
	protected override firstUpdated(): void {
		if (returnFocusTo !== this.event.id) return;
		returnFocusTo = undefined;
		requestAnimationFrame(() => this.focusEntry());
	}

	/** The event's own page (#805), in the app unless a new tab is asked for. */
	#onOpen(event: MouseEvent): void {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey)
			return;
		event.preventDefault();
		returnFocusTo = this.event.id;
		this.dispatchEvent(
			new CustomEvent("planu-navigate", {
				detail: { path: eventPath(this.event.id) },
				bubbles: true,
				composed: true,
			}),
		);
	}

	/** Puts the keyboard focus on the card's link. */
	focusEntry(): void {
		this.renderRoot.querySelector<HTMLElement>(".open")?.focus();
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-card": PlanuEventCard;
	}
}
