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
import { hasPlannedTime } from "../../domain/build-ics.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import { needsKindQuestion } from "../../domain/event-plan.js";
import { formatEventDates } from "../../domain/format-dates.js";
import { tagHue } from "../../domain/tags.js";
import { editEventPath, HOME_PATH } from "../auth/guard.js";
import { ConnectivityController } from "../connectivity-controller.js";
import { loadDialog } from "../load-dialog.js";
import type { NavigateRequest } from "../navigation.js";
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
import { renderOpeningHours } from "./opening-hours-section.js";
import { renderPlanLine } from "./plan-line.js";
import { renderTagList } from "./tag-list.js";
import { tagChipStyles } from "./tag-styles.js";

/** The share dialog's chunk loads when someone first opens it. */
const loadShareDialog = loadDialog(() => import("../sharing/share-dialog.js"));
const loadReminder = loadDialog(
	() => import("../notifications/event-reminder.js"),
);

/** Which confirmation is open: none, deleting or leaving. */
type Confirm = "" | "delete" | "leave";

/**
 * An event's own page (`/app/events/:id`, #805): its cover whole, what, when
 * and where, the description and the info link, and every action the viewer
 * may take on it. The route finds the event (in the local copy too, so it
 * works offline and from a direct link) and hands it here.
 *
 * The delete and leave confirmations repeat the card's on purpose, with the
 * same texts: the card's actions move here in #806, and theirs go away.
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

			/* Whole, never cropped: the card shows the 16:9 cut. */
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

			.meta {
				display: grid;
				gap: var(--wa-space-2xs);
				color: var(--wa-color-text-quiet);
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

			.actions {
				margin-block-start: var(--wa-space-l);
			}
		`,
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
	@state() private confirm: Confirm = "";
	@state() private busy = false;
	@state() private error = "";
	@state() private coverFailed = false;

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
		const { event } = this;
		const uid = this.#uid;
		const online = this.#network.online;
		const role = roleFor(event, uid);
		return html`
			${this.#renderCover()}
			<h2 tabindex="-1">${event.title}</h2>
			<div class="meta">
				${
					role === "editor" || role === "viewer"
						? html`<span><wa-badge variant="neutral">
								${role === "editor" ? msg("Shared: you can edit") : msg("Shared: view only")}
							</wa-badge></span>`
						: nothing
				}
				<span>${formatEventDates(event.startDate, event.endDate, event.allDay)}</span>
				${renderPlanLine(event)}
				${event.location ? html`<span>${event.location}</span>` : nothing}
			</div>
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
			<div class="actions wa-cluster wa-gap-xs">
				${
					canEdit(event, uid)
						? html`<wa-button data-action="edit" variant="brand" @click=${() => this.#navigate(editEventPath(this.event.id))}>${msg("Edit")}</wa-button>`
						: nothing
				}
				${
					canManageMembers(event, uid)
						? html`<wa-button data-action="share" appearance="outlined" ?disabled=${!online} @click=${this.#openShare}>
								${msg("Share")}
							</wa-button>`
						: nothing
				}
				${
					// Only a plan —a day and a time— goes to the calendar (ADR 0032).
					hasPlannedTime(event)
						? html`<wa-button data-action="ics" appearance="outlined" @click=${() => downloadEventFile(event)}>
									${msg("Add to calendar (.ics)")}
								</wa-button>
								<wa-button data-action="google" appearance="outlined" ?disabled=${!online} @click=${() => openInGoogleCalendar(event)}>
									${msg("Add to Google Calendar")}
								</wa-button>`
						: nothing
				}
				${
					canLeave(event, uid)
						? html`<wa-button data-action="leave" variant="danger" appearance="outlined" ?disabled=${!online} @click=${() => this.#ask("leave")}>
								${msg("Leave")}
							</wa-button>`
						: nothing
				}
				${
					canDelete(event, uid)
						? html`<wa-button data-action="delete" variant="danger" appearance="outlined" ?disabled=${!online} @click=${() => this.#ask("delete")}>
								${msg("Delete")}
							</wa-button>`
						: nothing
				}
			</div>
			${online ? nothing : html`<p data-offline>${msg("Some actions need a connection")}</p>`}
			${this.#renderConfirm("leave")} ${this.#renderConfirm("delete")}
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

	override willUpdate(changed: Map<string, unknown>): void {
		// A failed cover belongs to the image that failed: a new one is tried.
		if (changed.has("event")) {
			const previous = (changed.get("event") as StoredEvent | undefined)
				?.imageUrl;
			if (previous !== this.event?.imageUrl) this.coverFailed = false;
		}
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

	#renderConfirm(kind: "delete" | "leave") {
		const { title } = this.event;
		const leave = kind === "leave";
		return html`<wa-dialog
			label=${leave ? msg("Leave event") : msg("Delete event")}
			.open=${this.confirm === kind}
			@wa-hide=${this.#cancel}
		>
			<p>
				${
					leave
						? msg(
								str`You will stop seeing “${title}”. Its owner would have to invite you again.`,
							)
						: msg(
								str`This permanently deletes “${title}”. It cannot be undone.`,
							)
				}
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
				@click=${() => this.#remove(kind)}
			>
				${
					leave
						? this.busy
							? msg("Leaving…")
							: msg("Leave")
						: this.busy
							? msg("Deleting…")
							: msg("Delete")
				}
			</wa-button>
		</wa-dialog>`;
	}

	#navigate(path: string): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path },
				bubbles: true,
				composed: true,
			}),
		);
	}

	#openShare(): void {
		void loadShareDialog();
		this.sharing = true;
	}

	#ask(kind: Confirm): void {
		this.error = "";
		this.confirm = kind;
	}

	#cancel(): void {
		this.confirm = "";
	}

	/** Done, the event is no longer here to show: back to the list. */
	async #remove(kind: "delete" | "leave"): Promise<void> {
		const { eventRepository, event } = this;
		if (!eventRepository || this.busy) return;
		this.busy = true;
		this.error = "";
		// The local copy drops the event before the write ends, and this page
		// with it: the route hears this first and then sends the list.
		this.dispatchEvent(
			new CustomEvent("planu-event-removing", {
				detail: { id: event.id },
				bubbles: true,
				composed: true,
			}),
		);
		try {
			if (kind === "leave") await eventRepository.leave(event.id, this.#uid);
			else await eventRepository.delete(event.id, this.#uid);
			this.confirm = "";
			this.dispatchEvent(
				new CustomEvent<NavigateRequest>("planu-navigate", {
					detail: { path: HOME_PATH, replace: true },
					bubbles: true,
					composed: true,
				}),
			);
		} catch {
			// The user sees the failure and can try again.
			this.error =
				kind === "leave"
					? msg("You could not be removed from this event.")
					: msg("The event could not be deleted. Please try again.");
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
