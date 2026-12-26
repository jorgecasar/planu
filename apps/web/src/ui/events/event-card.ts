import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";
import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import { hasPlannedTime } from "../../domain/build-ics.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	dateBlockParts,
	formatEventDates,
	toInputDate,
} from "../../domain/format-dates.js";
import { tagHue } from "../../domain/tags.js";
import { getLocale } from "../../i18n/localization.js";
import { eventPath } from "../auth/guard.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { loadDialog } from "../load-dialog.js";
import {
	canDelete,
	canEdit,
	canLeave,
	canManageMembers,
	roleFor,
} from "../sharing/permissions.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { downloadEventFile, openInGoogleCalendar } from "./calendar-export.js";
import { renderDescription } from "./description.js";
import dateBlockStyles from "./event-card-date-block.css?inline";
import layoutStyles from "./event-card-layout.css?inline";
import { tagChipStyles } from "./tag-styles.js";

/** Font Awesome Free 6 «ellipsis» (CC BY 4.0), inline for the same reason
 * `landing.ts` gives: `<wa-icon>` fetches from an origin the CSP blocks. */
const ELLIPSIS_PATH =
	"M8 256a56 56 0 1 1 112 0A56 56 0 1 1 8 256zm160 0a56 56 0 1 1 112 0 56 56 0 1 1 -112 0zm216-56a56 56 0 1 1 0 112 56 56 0 1 1 0-112z";

/** The card whose page was opened last, to take the focus back to it. */
let returnFocusTo: string | undefined;

/** The share dialog's chunk loads when someone first opens it. */
const loadShareDialog = loadDialog(() => import("../sharing/share-dialog.js"));

/** Card for an event, with edit and delete actions. */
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

		/* The whole card opens the event's page without nesting controls: the
		   title is the one link, and its ::after stretches over the card. The
		   footer's own controls sit above that layer and keep their clicks. */
		wa-card {
			position: relative;
			flex: 1;
		}

		.open {
			color: inherit;
			text-decoration: none;
		}

		.open:focus-visible {
			outline: none;
		}

		.open::after {
			content: "";
			position: absolute;
			inset: 0;
			border-radius: var(--wa-panel-border-radius);
		}

		.open:focus-visible::after {
			outline: var(--wa-focus-ring);
			outline-offset: var(--wa-focus-ring-offset);
		}

		/* Lifts the controls above the title's stretched link. */
		.actions,
		.extras {
			position: relative;
			z-index: 1;
		}

		/* The dots sit at the card's edge and leave the title the width. */
		.actions {
			flex: none;
			margin-inline-end: calc(-1 * var(--wa-space-xs));
		}

		.actions wa-button::part(base) {
			min-inline-size: 2.5rem;
			padding-inline: var(--wa-space-xs);
		}

		.extras {
			justify-content: flex-end;
			margin-block-start: var(--wa-space-s);
		}

		.extras:not(:has(*)) {
			display: none;
		}

		.note {
			color: var(--wa-color-warning-on-quiet);
			font-weight: var(--wa-font-weight-semibold);
		}

		/* Two lines are a preview; the editor holds the rest. */
		.description {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			overflow: hidden;
			line-height: var(--wa-line-height-normal);
			margin-block-start: var(--wa-space-s);
			/* No gaps between blocks: they would take room from the two lines. */
			--wa-content-spacing: 0;
		}

		/* Not a definition list: it's two lines of metadata. A <dl> with
		   <div> that don't contain dt/dd is invalid and axe flags it. */
		.meta {
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			gap: var(--wa-space-2xs);
			margin-block-start: var(--wa-space-s);
			color: var(--wa-color-text-quiet);
			font-size: var(--wa-font-size-s);
		}

		.location {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			overflow: hidden;
			overflow-wrap: break-word;
		}

		/* An actual list, not a handful of <span>: a screen reader announces
		   how many there are. */
		.tags {
			display: flex;
			flex-wrap: wrap;
			gap: var(--wa-space-2xs);
			margin: var(--wa-space-s) 0 0;
			padding: 0;
			list-style: none;
		}

		`,
		// Last, so its rules win over the narrow layout above.
		unsafeCSS(layoutStyles),
	];

	@property({ attribute: false }) event!: StoredEvent;

	/** Every card but «Next up»: no description and no «More information»,
	 * which wait on the event's page. */
	@property({ type: Boolean, reflect: true }) compact = false;

	/** A line of status under the dates, such as "3 days left" (#777). */
	@property({ attribute: false }) note = "";

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@state() private confirming = false;
	@state() private deleting = false;
	@state() private sharing = false;
	@state() private leaving = false;
	@state() private confirmingLeave = false;
	@state() private error = "";
	/** The cover URL that failed to load; a new URL is tried again. */
	@state() private failedCover = "";

	/**
	 * Kept apart from `error`, which is only ever painted inside the delete
	 * dialog. Leaving reported its failures into that same field, where nothing
	 * renders them unless the delete dialog happens to be open — so a failed
	 * leave was completely silent.
	 */
	@state() private leaveError = "";

	/** With no session there are no permissions; `roleFor` returns `null`. */
	get #uid(): string {
		return this.user?.uid ?? "";
	}

	/**
	 * Whose event this is, when it is not the viewer's.
	 *
	 * Without it, a shared event looks like your own and its missing Delete
	 * button reads as a bug.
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

		// Local YYYY-MM-DD, so days are compared in the viewer's time zone.
		if (endDate && toInputDate(startDate) !== toInputDate(endDate)) {
			return this.#renderRangeBlock(startDate, endDate);
		}
		const { day, month } = dateBlockParts(startDate, getLocale());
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
		const { day, month } = dateBlockParts(endDate, getLocale());
		return html`<span class="date-block is-end-only" aria-hidden="true">
			<span class="until">${msg("Until")}</span>
			<span class="day">${day}</span>
			<span class="month">${month}</span>
		</span>`;
	}

	/** «12–15 Jun» within a month; otherwise each end with its own month. */
	#renderRangeBlock(startDate: Date, endDate: Date) {
		const start = dateBlockParts(startDate, getLocale());
		const end = dateBlockParts(endDate, getLocale());
		const sameMonth =
			toInputDate(startDate).slice(0, 7) === toInputDate(endDate).slice(0, 7);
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

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	/** Every action behind one «⋯» menu named after the event (GH-188,
	 * HU-969): «Edit» is an item of it at every viewport width, in full and
	 * compact cards alike. There is no standalone Edit button any more. */
	#renderActions(editInMenu: boolean) {
		const { event } = this;
		const uid = this.#uid;
		const online = this.#network.online;
		const items = [
			// Kept enabled offline, like the standalone Edit button on desktop.
			editInMenu
				? html`<wa-dropdown-item value="edit">
						${msg("Edit")}
					</wa-dropdown-item>`
				: nothing,
			// Only a plan —a day and a time— goes to the calendar (ADR 0032),
			// and at the top of the menu, not in a submenu (GH-770).
			...(hasPlannedTime(event)
				? [
						html`<wa-dropdown-item value="ics">
							${msg("Add to calendar (.ics)")}
						</wa-dropdown-item>`,
						html`<wa-dropdown-item value="google" ?disabled=${!online}>
							${msg("Add to Google Calendar")}
						</wa-dropdown-item>`,
					]
				: []),
			canManageMembers(event, uid)
				? html`<wa-dropdown-item value="share" ?disabled=${!online}>
						${msg("Share")}
					</wa-dropdown-item>`
				: nothing,
			canLeave(event, uid)
				? html`<wa-dropdown-item value="leave" ?disabled=${this.leaving || !online}>
						${msg("Leave")}
					</wa-dropdown-item>`
				: nothing,
			canDelete(event, uid)
				? html`<wa-dropdown-item value="delete" variant="danger" ?disabled=${!online}>
						${msg("Delete")}
					</wa-dropdown-item>`
				: nothing,
		].filter((item) => item !== nothing);
		if (items.length === 0) return nothing;

		return html`<wa-dropdown
			placement="bottom-end"
			@wa-select=${this.#onAction}
		>
			<wa-button slot="trigger" appearance="plain">
				<svg width="1em" height="1em" fill="currentColor" viewBox="0 0 448 512" aria-hidden="true">
					<path d=${ELLIPSIS_PATH}></path>
				</svg>
				<span class="wa-visually-hidden">
					${msg(str`More actions for “${event.title}”`)}
				</span>
			</wa-button>
			${
				online
					? nothing
					: html`<wa-dropdown-item data-offline disabled>
							${msg("Some actions need a connection")}
						</wa-dropdown-item>`
			}
			${items}
		</wa-dropdown>`;
	}

	#onAction(domEvent: Event): void {
		const { value } = (domEvent as CustomEvent<{ item: { value: string } }>)
			.detail.item;
		if (value === "edit") this.#onEdit();
		else if (value === "ics") downloadEventFile(this.event);
		else if (value === "google") openInGoogleCalendar(this.event);
		else if (value === "share") this.#openShare();
		else if (value === "leave") this.#askLeave();
		else if (value === "delete") this.#askDelete();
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

	#renderCover() {
		const { imageUrl } = this.event;
		if (!imageUrl) return nothing;
		// Offline with no kept copy the image fails: a neutral block, not the
		// browser's broken-image icon.
		if (imageUrl === this.failedCover) {
			return html`<div
				slot="media"
				class="cover-placeholder"
				aria-hidden="true"
			></div>`;
		}
		return html`<img
			slot="media"
			src=${imageUrl}
			alt=""
			loading="lazy"
			decoding="async"
			@error=${() => {
				this.failedCover = imageUrl;
			}}
		/>`;
	}

	#renderInfoLink() {
		const { event, compact } = this;
		if (!event.infoUrl || compact) return nothing;

		return html`<wa-button
			data-info-url
			appearance="plain"
			href=${event.infoUrl}
			target="_blank"
			rel="noopener noreferrer"
		>
			${msg("More information")}
			<span class="wa-visually-hidden">${event.title}</span>
		</wa-button>`;
	}

	override render() {
		const { event, compact } = this;
		return html`
			<wa-card class=${event.imageUrl ? "has-cover" : ""}>
				${this.#renderCover()}

				<div class="heading">
					${this.#renderDateBlock()}
					<div class="title-block">
						<h3><a class="open" href=${eventPath(event.id)} @click=${this.#onOpen}>${event.title}</a></h3>
					</div>
					<div class="actions">
						${this.#renderActions(canEdit(event, this.#uid))}
					</div>
				</div>

				<div class="meta">
					<span>${formatEventDates(event.startDate, event.endDate, event.allDay)}</span>
					${event.location ? html`<span class="location">${event.location}</span>` : nothing}
					${this.note ? html`<span class="note">${this.note}</span>` : nothing}
				</div>
				${
					!compact && event.description
						? renderDescription(event.description)
						: nothing
				}
				${this.#renderTags()}
				<div class="extras wa-cluster wa-gap-xs">
					${this.#renderRoleBadge()} ${this.#renderInfoLink()}
				</div>

				${
					this.leaveError
						? html`<wa-callout variant="danger" role="alert">
								${this.leaveError}
							</wa-callout>`
						: nothing
				}
			</wa-card>

			<wa-dialog
				label=${msg("Leave event")}
				.open=${this.confirmingLeave}
				@wa-hide=${this.#cancelLeave}
			>
				<p>
					${msg(str`You will stop seeing “${event.title}”. Its owner would have to invite you again.`)}
				</p>
				<wa-button slot="footer" appearance="outlined" @click=${this.#cancelLeave}>
					${msg("Cancel")}
				</wa-button>
				<wa-button
					slot="footer"
					variant="danger"
					?disabled=${this.leaving}
					@click=${this.#leave}
				>
					${this.leaving ? msg("Leaving…") : msg("Leave")}
				</wa-button>
			</wa-dialog>

			${
				canManageMembers(event, this.#uid)
					? html`<planu-share-dialog
							.event=${event}
							.open=${this.sharing}
							@planu-share-close=${this.#closeShare}
						></planu-share-dialog>`
					: nothing
			}

			<wa-dialog
				label=${msg("Delete event")}
				.open=${this.confirming}
				@wa-hide=${this.#cancelDelete}
			>
				<p>${msg(str`This permanently deletes “${event.title}”. It cannot be undone.`)}</p>
				${
					this.error
						? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
						: nothing
				}
				<wa-button slot="footer" appearance="outlined" @click=${this.#cancelDelete}>
					${msg("Cancel")}
				</wa-button>
				<wa-button
					slot="footer"
					variant="danger"
					?disabled=${this.deleting}
					@click=${this.#confirmDelete}
				>
					${this.deleting ? msg("Deleting…") : msg("Delete")}
				</wa-button>
			</wa-dialog>
		`;
	}

	/**
	 * Tells the list this card may be about to go: sent before the write, while
	 * the card is still in its place. The card disappears with the button that
	 * held the focus, so the list reads the neighbours now and puts the focus
	 * on one of them once the card is gone. If the write fails, nothing moves.
	 */
	#announceRemoving(): void {
		this.dispatchEvent(
			new CustomEvent("planu-event-removing", {
				detail: { id: this.event.id },
				bubbles: true,
				composed: true,
			}),
		);
	}

	/**
	 * Back from the page it opened, the keyboard returns to this card's link.
	 * After a frame: the shell moves the focus to `main` as it lands.
	 */
	protected override firstUpdated(): void {
		if (returnFocusTo !== this.event.id) return;
		returnFocusTo = undefined;
		requestAnimationFrame(() =>
			this.renderRoot.querySelector<HTMLElement>(".open")?.focus(),
		);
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

	/** Puts the keyboard focus on the first button of the card's actions. */
	focusEntry(): void {
		this.renderRoot.querySelector<HTMLElement>(".actions wa-button")?.focus();
	}

	#onEdit(): void {
		this.dispatchEvent(
			new CustomEvent("planu-edit-event", {
				detail: this.event,
				bubbles: true,
				composed: true,
			}),
		);
	}

	#openShare(): void {
		void loadShareDialog();
		this.sharing = true;
	}

	#closeShare(): void {
		this.sharing = false;
	}

	/**
	 * Remove yourself from someone else's event.
	 *
	 * The write sends exactly what the rule expects from a leaver: their uid
	 * out of `memberIds` and `roles`, and nothing else. See ADR 0006.
	 */
	#askLeave(): void {
		this.confirmingLeave = true;
	}

	#cancelLeave(): void {
		this.confirmingLeave = false;
	}

	async #leave(): Promise<void> {
		const { eventRepository, event } = this;
		if (!eventRepository || this.leaving) return;

		this.leaveError = "";
		this.leaving = true;
		this.#announceRemoving();
		try {
			await eventRepository.leave(event.id, this.#uid);
			this.confirmingLeave = false;
		} catch {
			// The user sees the failure and can try again.
			this.leaveError = msg("You could not be removed from this event.");
			this.confirmingLeave = false;
		} finally {
			this.leaving = false;
		}
	}

	#askDelete(): void {
		this.confirming = true;
	}

	#cancelDelete(): void {
		this.confirming = false;
	}

	async #confirmDelete(): Promise<void> {
		if (!this.eventRepository) return;

		this.deleting = true;
		this.error = "";
		this.#announceRemoving();
		try {
			await this.eventRepository.delete(this.event.id, this.#uid);
			this.confirming = false;
		} catch {
			// Without this catch the promise was rejected unhandled: the dialog
			// stayed open, the spinner stopped, and the user had no idea why
			// nothing was happening.
			this.error = msg("The event could not be deleted. Please try again.");
		} finally {
			this.deleting = false;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-card": PlanuEventCard;
	}
}
