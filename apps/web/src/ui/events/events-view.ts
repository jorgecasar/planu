import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
// For the event page: in a chunk of its own it grows the shell's preload map.
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/skeleton/skeleton.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement, nothing, unsafeCSS } from "lit";
import { customElement, state } from "lit/decorators.js";
import { canOffer, checkAvailability } from "../../domain/ai-availability.js";
import { type ListingState, listingState } from "../../domain/listing-state.js";
import { collectTags } from "../../domain/tags.js";
import { cloudReachable } from "./ai-model-session.js";
import "../calendar/month-menu.js";

import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	pendingEventDeletionContext,
	userContext,
} from "../../application/context.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	type DateRange,
	filterEvents,
	isNarrowed,
	type OwnershipFilter,
} from "../../domain/filter-events.js";
import { homeSections } from "../../domain/home-sections.js";
import { getLocale } from "../../i18n/localization.js";

import "./calendar-export.js";
import "./empty-state.js";
import "./event-card.js";
import "./event-filters.js";
import "./event-groups.js";
import "../inbox/inbox.js";
import "../notifications/push-ask-card.js";
// Not used here: the inbox page creates it, and its route loads this chunk.
import "../sharing/invitations-inbox.js";

import {
	type CloudAiPort,
	cloudAiContext,
} from "../../application/ports/cloud-ai.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { INBOX_PATH } from "../../domain/inbox-path.js";
import type { Neighbours } from "../../domain/neighbour-ids.js";
import { editEventPath, isVerified, NEW_EVENT_PATH } from "../auth/guard.js";
import type { NavigateRequest } from "../navigation.js";
import { ReceivedInvitesController } from "../sharing/received-invites-controller.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import type { PlanuEventCard } from "./event-card.js";
import type { FiltersChange, PlanuEventFilters } from "./event-filters.js";
import styles from "./events-view.css?inline";
import {
	captureNeighbours,
	focusNeighbour,
	type Opened,
	rememberOpened,
	takeOpened,
	untilDialogsClosed,
	untilRemoved,
} from "./focus-after-removal.js";

/**
 * The pages under `/app/events/` ("New event", editing one), loaded on
 * demand: see `app-shell.ts`.
 */
export const loadEventRoute = () => import("./event-route.js");

/** Listing of the user's events, with search and date filtering. */
@customElement("planu-events-view")
export class PlanuEventsView extends LitElement {
	static override styles = [webAwesomeStyles, unsafeCSS(styles)];

	@consume({ context: eventsContext, subscribe: true })
	@state()
	private eventsSnapshot: EventsSnapshot | undefined;

	/** Plans being deleted leave the list before the repository knows. */
	@consume({ context: pendingEventDeletionContext, subscribe: true })
	@state()
	private hiddenPlans: { isHidden(id: string): boolean } | undefined;

	/**
	 * Tells `firebase-provider.ts` whether this view is around to look at
	 * `eventsSnapshot`. See `eventsContext`'s doc comment in `context.ts`:
	 * without calling this, the subscription behind it would stay open on
	 * every route for the rest of the session instead of just this one.
	 */
	@consume({ context: eventsInterestContext, subscribe: true })
	private setEventsInterest: ((interested: boolean) => void) | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: cloudAiContext, subscribe: true })
	private cloudAi: CloudAiPort | undefined;

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@state() private searchTerm = "";
	@state() private range: DateRange = {};
	@state() private ownership: OwnershipFilter = "all";
	@state() private tags: string[] = [];
	@state() private aiAvailable = false;
	/** Invitations waiting in the inbox: the empty state points there. */
	@state() private pendingInvites = 0;

	/** Which removal the focus is waiting on; a newer one replaces it. */
	#removalToken = 0;

	readonly #onRemoving = async (e: Event): Promise<void> => {
		const { id } = (e as CustomEvent<{ id: string }>).detail;
		const token = ++this.#removalToken;
		const neighbours = captureNeighbours(this.renderRoot, id);
		if (!(await untilRemoved(this.renderRoot, id))) return;
		if (!(await untilDialogsClosed(this.renderRoot))) return;
		if (token !== this.#removalToken) return;
		this.#focusBeside(neighbours);
	};

	/** The event whose page was opened from this list, until it is checked. */
	#opened: Opened | undefined;

	readonly #onNavigate = (e: Event): void => {
		const origin = e.composedPath()[0] as Element;
		if (origin.localName !== "planu-event-card") return;
		rememberOpened(this.renderRoot, (origin as PlanuEventCard).event.id);
	};

	/** Back from a page where the event was deleted or left: nothing has focus. */
	protected override updated(): void {
		const opened = this.#opened;
		const snapshot = this.eventsSnapshot;
		if (!opened || snapshot?.status !== "ready") return;
		this.#opened = undefined;
		if (this.#listed.some((event) => event.id === opened.id)) return;
		// After a frame: the cards are painted and the shell has focused `main`.
		requestAnimationFrame(() => this.#focusBeside(opened.neighbours));
	}

	get #listed(): StoredEvent[] {
		const events = this.eventsSnapshot?.events ?? [];
		return events.filter((event) => !this.hiddenPlans?.isHidden(event.id));
	}

	#focusBeside(neighbours: Neighbours): void {
		focusNeighbour(this.renderRoot, neighbours, () => this.#focusStart());
	}

	override connectedCallback(): void {
		super.connectedCallback();
		this.#opened = takeOpened();
		this.addEventListener("planu-navigate", this.#onNavigate);
		this.addEventListener("planu-event-removing", this.#onRemoving);
		// Opens the live subscription behind `eventsContext` — see that
		// context's doc comment in `context.ts` for why this view has to say
		// so explicitly instead of the subscription just always being open.
		this.setEventsInterest?.(true);
		void this.refreshAiAvailability();
	}

	/**
	 * A button that always fails is worse than a button that isn't there, so
	 * `aiAvailable` stays false until the check says otherwise. Nothing is
	 * written once the element has been disconnected. `checkAvailability`
	 * never rejects: it turns any failure into `undefined`.
	 */
	private async refreshAiAvailability(): Promise<void> {
		// The device first; the cloud only keeps the feature on offer for a
		// premium account whose device has no built-in AI.
		const available =
			canOffer(await checkAvailability()) ||
			(await cloudReachable(this.user, this.cloudAi !== undefined));
		if (this.isConnected) this.aiAvailable = available;
	}

	/**
	 * Symmetric to `connectedCallback()` above: closes what it opened.
	 *
	 * A context-provided function call, not a bubbling DOM event:
	 * `disconnectedCallback()` runs after this element is already detached
	 * from the tree, with no parent left for an event to bubble through.
	 */
	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.removeEventListener("planu-navigate", this.#onNavigate);
		this.removeEventListener("planu-event-removing", this.#onRemoving);
		this.setEventsInterest?.(false);
	}

	constructor() {
		super();
		// An unverified account cannot read invitations (`firestore.rules`).
		new ReceivedInvitesController(
			this,
			() => [
				this.sharing,
				this.user && isVerified(this.user) ? this.user : null,
			],
			(invites) => {
				this.pendingInvites = invites?.length ?? 0;
			},
		);
		// The card doesn't know where editing happens: it emits and this view
		// sends it to the event's own page (`/app/events/:id/edit`).
		this.addEventListener("planu-edit-event", (domEvent) => {
			const { id } = (domEvent as CustomEvent<StoredEvent>).detail;
			this.#navigateTo(editEventPath(id));
		});
	}

	override render() {
		const all = this.#listed;
		const visible = filterEvents(
			all,
			this.searchTerm,
			this.range,
			this.ownership,
			this.user?.uid ?? "",
			this.tags,
		);

		const state = this.#stateOf(visible, all);
		// With nothing to search, filter or export, those controls stay out.
		const firstTime = state === "no-events";

		// What gets exported is what is being viewed: `visible`, the events that
		// already went through the filters, **before** grouping.
		// Passing the groups instead would leave the .ics with a single group,
		// and nothing would catch it: the unit tests use their own data and the
		// e2e only checks that a filter reduces things down to one VEVENT.
		return html`
      <div class=${firstTime ? "layout first-time" : "layout"}>
        ${firstTime ? nothing : this.#renderFilters(visible, all)}

        ${
					all.length > 0
						? html`<planu-month-menu .events=${visible}></planu-month-menu>`
						: nothing
				}

        <div class="listing">
          <planu-push-ask-card
            .allNotices=${true}
            @planu-push-ask-close=${this.#onPushAskClose}
          ></planu-push-ask-card>
          ${this.#renderList(state, visible)}
        </div>
      </div>
    `;
	}

	/** The offer's buttons are gone: the focus must not fall to the page. */
	#onPushAskClose(): void {
		this.#focusStart();
	}

	/** The search, or the empty state's first action when there is no search. */
	#focusStart(): void {
		const root = this.renderRoot;
		const filters = root.querySelector<PlanuEventFilters>(
			"planu-event-filters",
		);
		if (filters) filters.focusSearch();
		else
			root.querySelector<HTMLElement>("planu-empty-state, .empty a")?.focus();
	}

	#renderFilters(visible: StoredEvent[], all: StoredEvent[]) {
		return html`<planu-event-filters
      .ownerId=${this.user?.uid}
      .availableTags=${collectTags(all)}
      @planu-filters-change=${this.#onFilters}
    >
      <div slot="list-options" class="list-options">
        <planu-calendar-export
          mode="agenda"
          appearance="outlined"
          .events=${visible}
        ></planu-calendar-export>
      </div>
    </planu-event-filters>`;
	}

	#stateOf(visible: StoredEvent[], all: StoredEvent[]): ListingState {
		return listingState({
			status: this.eventsSnapshot?.status,
			total: all.length,
			visible: visible.length,
			ownership: this.ownership,
			narrowed: this.#narrowed,
		});
	}

	#renderList(state: ListingState, visible: StoredEvent[]) {
		if (state === "error") {
			return html`<wa-callout variant="danger" role="alert">
        ${msg(
					"Your events could not be loaded. Check your connection and reload.",
				)}
        <wa-button @click=${() => window.location.reload()}>
          ${msg("Reload")}
        </wa-button>
      </wa-callout>`;
		}
		if (state === "loading") return this.#renderSkeletons();
		if (state !== "list") return this.#renderEmpty(state);

		return this.#renderView(visible);
	}

	#renderView(visible: StoredEvent[]) {
		// The clock is an input and this view is the boundary where it's read,
		// so `homeSections` can be tested with a fixed instant. No timer: an
		// event that ends while the page is open moves to "past" on the next
		// render, rather than reordering the screen under the cursor.
		//
		// The **interface's** language, not the browser's: it governs the
		// collation of alphabetical order in `homeSections`.
		const sections = homeSections(visible, {
			now: new Date(),
			locale: getLocale(),
		});
		return html`<planu-event-groups
      .sections=${sections}
      ?narrowed=${this.#narrowed}
    ></planu-event-groups>`;
	}

	/**
	 * Whether the user has asked for something specific. Decides whether
	 * the past-events group comes out open (see `shouldRevealPast`) and
	 * also which "no results" message gets shown.
	 *
	 * A single source for both questions, and in `domain/`: they used to
	 * be duplicated and disagreed exactly on tags, so clicking the "music"
	 * tag and typing "music" —same intent, same results— would open the
	 * fold or not depending on which one you used.
	 */
	get #narrowed(): boolean {
		return isNarrowed({
			searchTerm: this.searchTerm,
			from: this.range.from,
			to: this.range.to,
			tags: this.tags,
		});
	}

	#renderSkeletons() {
		return html`<div class="grid">
      ${Array.from(
				{ length: 6 },
				() => html`<wa-skeleton style="height: 12rem"></wa-skeleton>`,
			)}
    </div>`;
	}

	/**
	 * "You don't have any events" and "your search finds nothing" are
	 * different problems, and so is the way out of each one.
	 */
	#renderEmpty(state: ListingState) {
		return html`<div class="empty">
      ${
				state !== "no-events"
					? html`<p>${this.#emptyFilteredMessage(state)}</p>`
					: this.pendingInvites > 0
						? this.#renderPendingInvites()
						: html`<planu-empty-state
            ?aiAvailable=${this.aiAvailable}
            @planu-create-event=${() => this.#navigateTo(`${NEW_EVENT_PATH}?mode=manual`)}
            @planu-open-generator=${this.#onNew}
            @planu-try-sample=${() => this.#navigateTo(`${NEW_EVENT_PATH}?mode=sample`)}
          ></planu-empty-state>`
			}
    </div>`;
	}

	#renderPendingInvites() {
		return html`<p>${msg("Accept the invitation to see its event here.")}</p>
      <p>
        <a href=${INBOX_PATH} @click=${this.#onInboxLink}>
          ${msg("Go to your inbox")}
        </a>
      </p>`;
	}

	/** Client-side navigation unless the click asks for a new tab or window. */
	#onInboxLink(event: MouseEvent): void {
		const { button, metaKey, ctrlKey, shiftKey, altKey } = event;
		if (button !== 0 || metaKey || ctrlKey || shiftKey || altKey) return;
		event.preventDefault();
		this.#navigateTo(INBOX_PATH);
	}

	/** "No results", explained by the filter that caused it: see `listingState`. */
	#emptyFilteredMessage(state: ListingState): string {
		if (state === "none-shared") {
			return msg("Nobody has shared an event with you yet.");
		}
		if (state === "none-mine") {
			return msg("You have not created any events yet.");
		}
		return msg("No events match your search, tags or date filter.");
	}

	#onFilters(event: Event): void {
		const detail = (event as CustomEvent<FiltersChange>).detail;
		this.searchTerm = detail.searchTerm;
		this.range = { from: detail.from, to: detail.to };
		this.ownership = detail.ownership;
		this.tags = detail.tags;
	}

	/** "New event" is a page of its own (`/app/events/new`, #761). */
	#onNew(): void {
		this.#navigateTo(NEW_EVENT_PATH);
	}

	/** This view knows no router: the shell navigates (`planu-navigate`). */
	#navigateTo(path: string): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path },
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-events-view": PlanuEventsView;
	}
}
