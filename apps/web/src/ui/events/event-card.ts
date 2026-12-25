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
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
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
import { dateBlockParts, formatEventDates } from "../../domain/format-dates.js";
import { linkify } from "../../domain/linkify.js";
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
import { tagChipStyles } from "./tag-styles.js";

/** Font Awesome Free 6 «ellipsis» (CC BY 4.0), inline for the same reason
 * `landing.ts` gives: `<wa-icon>` fetches from an origin the CSP blocks. */
const ELLIPSIS_PATH =
	"M8 256a56 56 0 1 1 112 0A56 56 0 1 1 8 256zm160 0a56 56 0 1 1 112 0 56 56 0 1 1 -112 0zm216-56a56 56 0 1 1 0 112 56 56 0 1 1 0-112z";

/** Matches the project's mobile breakpoint used in component stylesheets. */
const NARROW_MEDIA = "(max-width: 40rem)";

/** The card whose page was opened last, to take the focus back to it. */
let returnFocusTo: string | undefined;

/** The share dialog's chunk loads when someone first opens it. */
const loadShareDialog = loadDialog(() => import("../sharing/share-dialog.js"));

/** Card for an event, with edit and delete actions. */
@customElement("planu-event-card")
export class PlanuEventCard extends LitElement {
	static override styles = [
		webAwesomeStyles,
		tagChipStyles,
		css`
		:host {
			display: block;
		}

		/* h3, not h2: since T19 the card always lives inside a group, and that
		   group has an h2 with its own name. With h2 here, the event would end
		   up as a *sibling* of its group (h1 → h2 Upcoming → h2 Concert), and
		   navigating by headings gave no structure at all. Headings cross the
		   shadow DOM boundary, so the level is counted across components, not
		   within each one. */
		h3 {
			margin: 0;
			font-size: var(--wa-font-size-l);
		}

		img {
			display: block;
			inline-size: 100%;
			aspect-ratio: 16 / 9;
			object-fit: cover;
		}

		/* Stands in for a cover that cannot be loaded (offline, no kept copy). */
		.cover-placeholder {
			inline-size: 100%;
			aspect-ratio: 16 / 9;
			background: var(--wa-color-neutral-fill-quiet);
		}

		p {
			margin: 0 0 var(--wa-space-s);
		}

		/* The card leads with when, then what (GH-188). */
		.heading {
			display: flex;
			align-items: flex-start;
			gap: var(--wa-space-m);
		}

		.title-block {
			display: grid;
			gap: var(--wa-space-2xs);
			min-inline-size: 0;
		}

		.date-block {
			flex: none;
			display: grid;
			place-content: center;
			justify-items: center;
			inline-size: 3.5rem;
			min-block-size: 3.5rem;
			border-radius: var(--wa-border-radius-m);
			background: var(--wa-color-brand-fill-quiet);
			color: var(--wa-color-brand-on-quiet);
			line-height: var(--wa-line-height-condensed);
		}

		.date-block .day {
			font-size: var(--wa-font-size-xl);
			font-weight: var(--wa-font-weight-bold);
			font-variant-numeric: tabular-nums;
		}

		.date-block .month {
			font-size: var(--wa-font-size-xs);
			text-transform: uppercase;
		}

		.date-block.undated {
			background: var(--wa-color-neutral-fill-quiet);
			color: var(--wa-color-neutral-on-quiet);
			font-size: var(--wa-font-size-xs);
		}

		/* The whole card opens the event's page without nesting controls: the
		   title is the one link, and its ::after stretches over the card. The
		   footer's own controls sit above that layer and keep their clicks. */
		wa-card {
			position: relative;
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

		/* One wrapper lifts all footer controls above the title's layer. */
		.actions {
			position: relative;
			z-index: 1;
		}

		/* wa-dropdown is display: contents, so the margin goes on its
		   trigger, which is the actual flex item. */
		.actions [slot="trigger"] {
			margin-inline-start: auto;
		}

		:host([compact]) wa-card {
			--spacing: var(--wa-space-s);
		}

		/* Nothing in the body but a failed-leave alert: no empty padded band. */
		:host([compact]) wa-card:not(.alerting)::part(body) {
			display: none;
		}

		:host([compact]) .title-block {
			flex: 1;
		}

		:host([compact]) .actions {
			flex: none;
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
		}

		/* Above the title's stretched layer, like the footer, so it opens. */
		.description a {
			position: relative;
			z-index: 1;
		}

		/* Not a definition list: it's two lines of metadata. A <dl> with
		   <div> that don't contain dt/dd is invalid and axe flags it. */
		.meta {
			display: grid;
			gap: var(--wa-space-2xs);
			color: var(--wa-color-text-quiet);
			font-size: var(--wa-font-size-s);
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
	];

	@property({ attribute: false }) event!: StoredEvent;

	/** A row for the home screen's lists (#777): no cover, description or
	 * tags, and the actions beside the title instead of in a footer. */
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
	@state() private narrow = false;

	#narrowQuery: MediaQueryList | undefined;
	#onNarrowChange = (event: MediaQueryListEvent): void => {
		this.narrow = event.matches;
	};

	override connectedCallback(): void {
		super.connectedCallback();
		this.#narrowQuery = window.matchMedia(NARROW_MEDIA);
		this.narrow = this.#narrowQuery.matches;
		this.#narrowQuery.addEventListener("change", this.#onNarrowChange);
	}

	override disconnectedCallback(): void {
		this.#narrowQuery?.removeEventListener("change", this.#onNarrowChange);
		this.#narrowQuery = undefined;
		super.disconnectedCallback();
	}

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
		const date = this.event.startDate ?? this.event.endDate;
		if (!date) {
			return html`<span class="date-block undated" aria-hidden="true">
				${msg("No date")}
			</span>`;
		}
		const { day, month } = dateBlockParts(date, getLocale());
		return html`<span class="date-block" aria-hidden="true">
			<span class="day">${day}</span>
			<span class="month">${month}</span>
		</span>`;
	}

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	/** All but «Edit» behind one «⋯» menu named after the event (GH-188):
	 * seven cards used to read «Edit, Share, Delete» with nothing apart.
	 * On mobile compact cards, «Edit» moves in here too (HU-800). */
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

	override render() {
		const { event, compact } = this;
		const editable = canEdit(event, this.#uid);
		const editInMenu = compact && this.narrow && editable;
		const actions = html`<div
			slot=${ifDefined(compact ? undefined : "footer")}
			class="actions wa-cluster wa-gap-xs"
		>
			${this.#renderRoleBadge()}
			${
				editable && !editInMenu
					? html`<wa-button appearance="plain" @click=${this.#onEdit}>
							${msg("Edit")}
							<span class="wa-visually-hidden">${event.title}</span>
						</wa-button>`
					: nothing
			}
			${
				// A compact row keeps to one line: the link waits in the editor.
				event.infoUrl && !compact
					? html`<wa-button
							data-info-url
							appearance="plain"
							href=${event.infoUrl}
							target="_blank"
							rel="noopener noreferrer"
						>
							${msg("More information")}
							<span class="wa-visually-hidden">${event.title}</span>
						</wa-button>`
					: nothing
			}
			${this.#renderActions(editInMenu)}
		</div>`;
		return html`
			<wa-card class=${this.leaveError ? "alerting" : ""}>
				${compact ? nothing : this.#renderCover()}

				<div slot="header" class="heading">
					${this.#renderDateBlock()}
					<div class="title-block">
						<h3><a class="open" href=${eventPath(event.id)} @click=${this.#onOpen}>${event.title}</a></h3>
						<div class="meta">
							<span>${formatEventDates(event.startDate, event.endDate, event.allDay)}</span>
							${event.location ? html`<span>${event.location}</span>` : nothing}
							${this.note ? html`<span class="note">${this.note}</span>` : nothing}
						</div>
					</div>
					${compact ? actions : nothing}
				</div>

				${
					compact
						? nothing
						: html`${
								event.description
									? html`<p class="description">${linkify(
											event.description,
										).map(({ text, href }) =>
											href
												? html`<a href=${href} target="_blank" rel="noopener noreferrer">${text}</a>`
												: text,
										)}</p>`
									: nothing
							}
							${this.#renderTags()} ${actions}`
				}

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
