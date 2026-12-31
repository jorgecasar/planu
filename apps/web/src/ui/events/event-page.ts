import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";
// Always loaded before this page (the shell enters `/app/events/*` through
// it). Imported here so the bundler sees that everything this page shares
// with the listing is already loaded: without it, each shared module split
// into a chunk of its own, and the shell's preload map grew with each one.
import "./events-view.js";
import "./kind-question.js";
import "./suggested-info.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import { needsKindQuestion } from "../../domain/event-plan.js";
import { formatEventDates } from "../../domain/format-dates.js";
import { repeatEventDraft } from "../../domain/repeat-event.js";
import { tagHue } from "../../domain/tags.js";
import { editEventPath, HOME_PATH } from "../auth/guard.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { loadDialog } from "../load-dialog.js";
import type { NavigateRequest } from "../navigation.js";
import { canEdit, canManageMembers, roleFor } from "../sharing/permissions.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import { renderDescription } from "./description.js";
import {
	type EventPageActions,
	eventPageActionStyles,
	renderActionRow,
	renderTopBar,
} from "./event-page-actions.js";
import { renderOpeningHours } from "./opening-hours-section.js";
import { renderPlanLine } from "./plan-line.js";
import { renderTagList } from "./tag-list.js";
import { tagChipStyles } from "./tag-styles.js";

/** The share dialog's chunk loads when someone first opens it. */
const loadShareDialog = loadDialog(() => import("../sharing/share-dialog.js"));
const loadReminder = loadDialog(
	() => import("../notifications/event-reminder.js"),
);

/**
 * An event's own page (`/app/events/:id`, #805): its cover whole, what, when
 * and where, the description and the info link, and every action the viewer
 * may take on it. The route finds the event (in the local copy too, so it
 * works offline and from a direct link) and hands it here.
 *
 * The delete and leave confirmations repeat the card's on purpose, with the
 * same texts: the card's actions move here in #806, and theirs go away.
 *
 * The cover is shown whole, never cropped: the card shows the 16:9 cut.
 */
@customElement("planu-event-page")
export class PlanuEventPage extends LitElement {
	static override styles = [
		webAwesomeStyles,
		tagChipStyles,
		css`
			:host {
				display: block;
				max-inline-size: 48rem;
				margin-inline: auto;
				padding: var(--wa-space-l);
			}

			img {
				display: block;
				max-inline-size: 100%;
				max-block-size: 70dvh;
				object-fit: contain;
				margin-inline: auto;
				border-radius: var(--wa-border-radius-m);
			}

			h2 {
				margin-block: var(--wa-space-m) var(--wa-space-xs);
			}

			h2:focus {
				outline: none;
			}

			.description {
				margin-block: var(--wa-space-m);
			}

			planu-markdown:not(:defined) {
				white-space: pre-line;
			}

			.tags {
				display: flex;
				flex-wrap: wrap;
				gap: var(--wa-space-2xs);
				margin: var(--wa-space-s) 0 0;
			}

			planu-event-reminder {
				margin-block-start: var(--wa-space-m);
			}
		`,
		eventPageActionStyles,
	];

	@property({ attribute: false }) event!: StoredEvent;

	/** Every tag the viewer uses, for the editor's suggestions. */
	@property({ attribute: false }) knownTags: readonly string[] = [];

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	@consume({ context: eventRepositoryContext, subscribe: true })
	private eventRepository: EventRepositoryPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@state() private sharing = false;
	@state() private leaving = false;
	@state() private busy = false;
	@state() private error = "";
	@state() private coverFailed = false;
	/** The draft of a repeat, while the person writes it. */
	@state() private copy: Partial<PlanuEvent> | undefined;

	#network = new ConnectivityController(this, () => this.connectivity);

	/** With no session there are no permissions; `roleFor` returns `null`. */
	get #uid(): string {
		return this.user?.uid ?? "";
	}

	override connectedCallback(): void {
		super.connectedCallback();
		void loadReminder();
	}

	/** Arriving here, the keyboard and screen reader start at the title. */
	protected override firstUpdated(): void {
		this.renderRoot.querySelector<HTMLElement>("h2")?.focus();
	}

	override render() {
		if (this.copy) return this.#renderRepeat(this.copy);
		const { event } = this;
		const uid = this.#uid;
		const online = this.#network.online;
		const role = roleFor(event, uid);
		const actions = this.#actions(uid, online);
		return html`
			${renderTopBar(actions)}
			${this.#renderCover()}
			<h2 tabindex="-1">${event.title}</h2>
			<div class="meta wa-stack wa-gap-2xs wa-color-text-quiet">
				${
					role === "editor" || role === "viewer"
						? html`<span><wa-badge variant="neutral">
								${role === "editor" ? msg("Shared: you can edit") : msg("Shared: view only")}
							</wa-badge></span>`
						: nothing
				}
				<span>${formatEventDates(event.startDate, event.endDate, event.allDay)}</span>
				${renderPlanLine(event)}
				${this.#renderLocation()}
			</div>
			${renderActionRow(actions)}
			${online ? nothing : html`<p data-offline>${msg("Some actions need a connection")}</p>`}
			${event.description ? renderDescription(event.description) : nothing}
			${renderOpeningHours(event)}
			${
				event.infoUrl
					? html`<p><a
							data-info-url
							href=${event.infoUrl}
							target="_blank"
							rel="noopener noreferrer"
						>${msg("More information")}</a></p>`
					: nothing
			}
			${
				event.isPublic && event.infoUrl
					? html`<planu-suggested-info .eventId=${event.id} .infoUrl=${event.infoUrl} .online=${online}></planu-suggested-info>`
					: nothing
			}
			${renderTagList(
				"tags",
				msg("Tags"),
				event.tags,
				(tag) =>
					html`<wa-tag size="s" style=${`--hue: ${tagHue(tag)}`}>${tag}</wa-tag>`,
			)}
			${
				canEdit(event, uid) && needsKindQuestion(event)
					? html`<planu-kind-question .event=${event}></planu-kind-question>`
					: nothing
			}
			${role ? html`<planu-event-reminder .event=${event}></planu-event-reminder>` : nothing}
			${this.#renderLeaveConfirm()}
			${
				canManageMembers(event, uid)
					? html`<planu-share-dialog
							.event=${event}
							.open=${this.sharing}
							@planu-share-close=${() => {
								this.sharing = false;
							}}
						></planu-share-dialog>`
					: nothing
			}
		`;
	}

	#actions(uid: string, online: boolean): EventPageActions {
		return {
			event: this.event,
			uid,
			online,
			back: () => this.#navigate(HOME_PATH),
			edit: () => this.#navigate(editEventPath(this.event.id)),
			repeat: () => {
				this.copy = repeatEventDraft(this.event);
			},
			share: () => this.#openShare(),
			leave: () => this.#askLeave(),
			remove: () => this.#delete(),
		};
	}

	override willUpdate(changed: Map<string, unknown>): void {
		// A failed cover belongs to the image that failed: a new one is tried.
		if (changed.has("event")) {
			const previous = changed.get("event") as StoredEvent | undefined;
			if (previous?.imageUrl !== this.event?.imageUrl) this.coverFailed = false;
			// A copy of one plan must not stay open over another's page.
			if (previous?.id !== this.event?.id) this.copy = undefined;
		}
	}

	/**
	 * Saved or cancelled, back to the list, as from «New plan». The editor is
	 * not imported: the route that loads this page has already defined it, and
	 * importing it here would split its chunk.
	 */
	#renderRepeat(copy: Partial<PlanuEvent>) {
		return html`<h2>${msg("New plan")}</h2>
			<planu-event-editor
				open
				.copy=${true}
				.knownTags=${this.knownTags}
				.draft=${copy}
				@planu-editor-close=${this.#goHome}
			></planu-event-editor>`;
	}

	#renderCover() {
		const { imageUrl } = this.event;
		// Offline with no kept copy the image fails: no broken-image icon.
		if (!imageUrl || this.coverFailed) return nothing;
		return html`<img
			src=${imageUrl}
			alt=""
			decoding="async"
			@error=${() => {
				this.coverFailed = true;
			}}
		/>`;
	}

	#renderLocation() {
		const { location } = this.event;
		if (!location) return nothing;
		const query = encodeURIComponent(location);
		return html`<span>${location}</span>
			<span><a
					href=${`https://www.google.com/maps/search/?api=1&query=${query}`}
					target="_blank"
					rel="noopener noreferrer"
				>${msg("Get directions")}</a></span>`;
	}

	#renderLeaveConfirm() {
		const { title } = this.event;
		return html`<wa-dialog
			label=${msg("Leave plan")}
			.open=${this.leaving}
			@wa-hide=${this.#cancel}
		>
			<p>
				${msg(
					str`You will stop seeing “${title}”. Its owner would have to invite you again.`,
				)}
			</p>
			${
				this.error
					? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
					: nothing
			}
			<wa-button slot="footer" appearance="outlined" @click=${this.#cancel}>
				${msg("Cancel")}
			</wa-button>
			<wa-button
				slot="footer"
				variant="danger"
				?disabled=${this.busy}
				@click=${this.#leave}
			>
				${this.busy ? msg("Leaving…") : msg("Leave")}
			</wa-button>
		</wa-dialog>`;
	}

	#emit<T>(type: string, detail: T): void {
		this.dispatchEvent(
			new CustomEvent<T>(type, { detail, bubbles: true, composed: true }),
		);
	}

	#navigate(path: string): void {
		this.#emit<NavigateRequest>("planu-navigate", { path });
	}

	#goHome(): void {
		this.#emit<NavigateRequest>("planu-navigate", {
			path: HOME_PATH,
			replace: true,
		});
	}

	#openShare(): void {
		void loadShareDialog();
		this.sharing = true;
	}

	#askLeave(): void {
		this.error = "";
		this.leaving = true;
	}

	#cancel(): void {
		this.leaving = false;
	}

	/** No confirmation: the shell holds the deletion so it can be undone. */
	#delete(): void {
		this.#emit("planu-delete-event", {
			id: this.event.id,
			ownerUid: this.#uid,
		});
		this.#goHome();
	}

	/** Left, the event is no longer here to show: back to the list. */
	async #leave(): Promise<void> {
		const { eventRepository, event } = this;
		if (!eventRepository || this.busy) return;
		this.busy = true;
		this.error = "";
		// The local copy drops the event before the write ends, and this page
		// with it: the route hears this first and then sends the list.
		this.#emit("planu-event-removing", { id: event.id });
		try {
			await eventRepository.leave(event.id, this.#uid);
			this.leaving = false;
			this.#goHome();
		} catch {
			// The user sees the failure and can try again.
			this.error = msg("You could not be removed from this plan.");
		} finally {
			this.busy = false;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-page": PlanuEventPage;
	}
}
