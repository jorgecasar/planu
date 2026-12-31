import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import {
	type AnalyticsPort,
	analyticsContext,
	noopAnalytics,
} from "../../application/ports/analytics.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import {
	appConnectivity,
	type Connectivity,
} from "../../domain/connectivity.js";
import type { EventRole, StoredEvent } from "../../domain/event.js";
import { buildInvitationMessage } from "../../domain/invitation-message.js";
import { inviteEventDetails } from "../../domain/invite-event-details.js";
import { ConnectivityController } from "../connectivity-controller.js";
import "../notifications/push-ask-card.js";
import { AccessList, type Person } from "./access-list.js";
import { renderOwner, renderPerson } from "./access-rows.js";
import { buildInvitationLink } from "./invitation-link.js";
import { canManageMembers } from "./permissions.js";
import {
	atGuestCapacity,
	PersonActionsController,
} from "./person-actions-controller.js";
import { shareDialogStyles } from "./share-dialog.styles.js";
import {
	renderAccessStatus,
	renderHandoff,
	renderOffers,
	renderRestoreActions,
} from "./share-dialog-sections.js";
import type { ShareLinkSection } from "./share-link-section.js";
import "./username-invite.js";

/**
 * Whether a `wa-hide` / `wa-after-hide` is the dialog's own. Web Awesome
 * dispatches them bubbling and composed, so closing the role select or a
 * guest's menu reached the dialog too and closed it, losing what was typed.
 */
function isOwnEvent(domEvent: Event): boolean {
	return domEvent.target === domEvent.currentTarget;
}

/** Invite people to an event, change a guest's role, and remove them. */
@customElement("planu-share-dialog")
export class PlanuShareDialog extends LitElement {
	static override styles = shareDialogStyles;

	@property({ type: Boolean }) open = false;

	@property({ attribute: false }) event!: StoredEvent;

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: analyticsContext, subscribe: true })
	private analytics: AnalyticsPort = noopAnalytics;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	readonly #access = new AccessList(this, {
		reportError: (error, context) => this.errorReporter.report(error, context),
		getSharing: () => this.sharing,
		getEvent: () => this.event,
		getUser: () => this.user,
	});

	readonly #actions = new PersonActionsController(this, {
		getSharing: () => this.sharing,
		getEvent: () => this.event,
		getUser: () => this.user,
		getPeople: () => this.#access.people,
		isLoading: () => this.#access.loading,
		isBlocked: () => this.busy,
		reload: () => this.#access.load(),
		onStart: (clearNotice) => {
			this.error = "";
			if (clearNotice) this.notice = "";
		},
	});

	/** Loaded on first open: it keeps this chunk, fetched per card, in budget. */
	#link: ShareLinkSection | undefined;

	/** Inviting by email; the actions on a person keep their own flag. */
	@state() private busy = false;
	@state() private error = "";
	@state() private notice = "";

	/**
	 * What the owner can send to the person just invited. planu mails nobody
	 * (ADR 0012): this is the owner's own share sheet or clipboard.
	 */
	@state() private handoff:
		| { subject: string; link: string; canShare: boolean }
		| undefined;

	@state() private copied = false;
	@state() private offerPush = false;

	/**
	 * Whether the body is in the DOM: from opening until the hide animation
	 * ends. Every card mounts a closed dialog, and an always-rendered form
	 * put two fields per card in the page that nobody could reach — Chrome
	 * flagged each `wa-select`'s inner inputs and the email field.
	 */
	@state() private mounted = false;

	override willUpdate(changed: Map<string, unknown>): void {
		if (this.open) this.mounted = true;
		// Also on `event`: the card can hand over a fresh snapshot while the
		// dialog is open, and listening only to `open` left the list showing
		// membership that had already changed underneath it.
		if ((changed.has("open") || changed.has("event")) && this.open) {
			this.error = "";
			this.notice = "";
			this.handoff = undefined;
			this.copied = false;
			this.#access.reset();
			void this.#access.load();
			this.#actions.dismiss();
			void this.#syncLink(changed.has("open"));
		}
		// Not on `event`: the snapshot of the removal itself must not silence it.
		if (changed.has("open")) {
			this.offerPush = false;
			this.#actions.forget();
		}
	}

	async #syncLink(reopened: boolean): Promise<void> {
		const { ShareLinkSection } = await import("./share-link-section.js");
		this.#link ??= new ShareLinkSection(this, {
			reportError: (error, context) =>
				this.errorReporter.report(error, context),
			getSharing: () => this.sharing,
			getEventId: () => {
				const { event, user } = this;
				return event && user && canManageMembers(event, user.uid)
					? event.id
					: undefined;
			},
		});
		this.#link.sync(reopened);
	}

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	#network = new ConnectivityController(this, () => this.connectivity);

	override render() {
		const { event, user } = this;
		if (!event || !user || !canManageMembers(event, user.uid)) return nothing;

		return html`
			<wa-dialog
				label=${msg(str`Share “${event.title}”`)}
				.open=${this.open}
				@wa-hide=${this.#close}
				@wa-after-hide=${this.#onAfterHide}
			>
				${this.mounted ? this.#renderBody(user) : nothing}
			</wa-dialog>
		`;
	}

	#onAfterHide(domEvent: Event): void {
		if (!isOwnEvent(domEvent)) return;
		this.mounted = false;
	}

	#renderBody(user: SessionUser) {
		const actions = this.#actions;
		const { online } = this.#network;
		const pending = this.busy || actions.busy;
		const error = this.error || actions.error;

		return html`
				${
					online
						? nothing
						: html`<wa-callout variant="neutral" data-offline>
								${msg("You are offline. Inviting, changing access and sending invitations need a connection.")}
							</wa-callout>`
				}
				${
					error
						? html`<wa-callout variant="danger" role="alert">${error}</wa-callout>`
						: nothing
				}
				${
					this.notice
						? html`<wa-callout variant="success" role="status">${this.notice}</wa-callout>`
						: nothing
				}
				<div class="live" role="status">${actions.announcement}</div>
				${renderRestoreActions(actions, pending || !online)}

				<form @submit=${this.#onInvite}>
					<wa-input
						name="email"
						type="email"
						autocomplete="off"
						label=${msg("Invite by email")}
						required
						enterkeyhint="done"
					></wa-input>
					<wa-select
						name="role"
						label=${msg("Role")}
						hint=${msg("Viewer: can see the plan. Editor: can also change its details. Neither can invite, remove people or delete the plan.")}
						value="viewer"
					>
						<wa-option value="viewer">${msg("Viewer")}</wa-option>
						<wa-option value="editor">${msg("Editor")}</wa-option>
					</wa-select>
					<wa-button type="submit" variant="brand" ?disabled=${pending || !online}>
						${msg("Invite")}
					</wa-button>
				</form>
				<planu-username-invite
					.eventId=${this.event.id}
					.canSend=${online && !pending && !this.#atCapacity()}
					@planu-username-invited=${this.#reload}
				></planu-username-invite>
				${renderHandoff(this.handoff, this.copied, this.#shareLink, this.#copyLink)}
				<h3 tabindex="-1">${msg("People with access")}</h3>
				<ul class="wa-list-plain">
					${renderOwner(user)}
					${this.#access.people.map((person) =>
						renderPerson(
							person,
							pending,
							this.#onAction,
							person.key === actions.confirmingKey
								? {
										onConfirm: () => void actions.confirmRemove(person),
										onCancel: () => actions.cancelRemove(person),
									}
								: undefined,
						),
					)}
				</ul>
				${renderOffers(
					this.#access.offers,
					pending || !online,
					(id) => void actions.withdrawOffer(id),
				)}
				${renderAccessStatus(this.#access, this.#retryLoad)}
				${this.#link?.render(online)}
				${this.offerPush ? html`<planu-push-ask-card></planu-push-ask-card>` : nothing}
		`;
	}

	readonly #reload = (): void => {
		void this.#access.load();
	};

	readonly #retryLoad = (): void => {
		this.#access.reset();
		void this.#access.load();
	};

	readonly #copyLink = async (): Promise<void> => {
		const { handoff } = this;
		if (!handoff) return;
		// Each attempt starts unconfirmed: a copy that worked earlier says
		// nothing about this one.
		this.copied = false;
		try {
			await navigator.clipboard.writeText(handoff.link);
			this.#clearErrors();
			this.copied = true;
		} catch {
			// The user sees the failure and can try again.
			this.#clearErrors();
			this.error = msg("The link could not be copied.");
		}
	};

	#clearErrors(): void {
		this.error = "";
		this.#actions.clearError();
	}

	readonly #shareLink = async (): Promise<void> => {
		const { handoff } = this;
		if (!handoff) return;
		try {
			await navigator.share({ title: handoff.subject, url: handoff.link });
		} catch (error) {
			// Closing the sheet is a choice, not a failure.
			if (error instanceof DOMException && error.name === "AbortError") return;
			// A newer handoff, or a closed one, must not be overwritten.
			if (this.handoff !== handoff) return;
			this.handoff = { ...handoff, canShare: false };
			await this.#copyLink();
		}
	};

	readonly #onAction = (person: Person, domEvent: Event): void => {
		const value = (domEvent as CustomEvent<{ item: { value: string } }>).detail
			.item.value;

		if (value === "remove") {
			if (person.pending) void this.#actions.cancelInvite(person);
			else this.#actions.askRemove(person);
			return;
		}
		if (value !== person.role) {
			void this.#actions.changeRole(person, value as EventRole);
		}
	};

	#atCapacity(): boolean {
		return atGuestCapacity(this.event, this.#access.people);
	}

	async #onInvite(domEvent: SubmitEvent): Promise<void> {
		domEvent.preventDefault();

		const { sharing, event, user } = this;
		if (!sharing || !event || !user) return;
		if (this.busy || this.#actions.busy) return;

		// Captured before any await: by the time the write resolves Lit has
		// re-rendered, `domEvent.target` is null, and calling reset() on it threw
		// — which skipped the reload right after it and left the list stale.
		const form = domEvent.target as HTMLFormElement;
		const data = new FormData(form);
		const email = String(data.get("email") ?? "").trim();
		const role = String(data.get("role") ?? "viewer") as EventRole;
		if (!email) return;

		this.#clearErrors();
		this.notice = "";
		this.handoff = undefined;
		this.copied = false;
		this.busy = true;
		try {
			// A rejection is a failed lookup, not "no account": it lands in the
			// catch below.
			const invited = await sharing.findUserByEmail(email);

			if (invited?.uid === event.userId) {
				this.error = msg("You already own this plan.");
				return;
			}

			if (invited && event.memberIds?.includes(invited.uid)) {
				this.error = msg("That person is already in this plan.");
				return;
			}

			// Counting members alone oversubscribes: with 19 guests and 5 live
			// invitations, the first to accept gets in and the rest are told to
			// try again for something retrying will never fix.
			if (this.#atCapacity()) {
				this.error = msg("This plan has reached its limit of guests.");
				return;
			}

			// An offer, not a membership. They join when they accept; until then
			// nothing of this event reaches them. With no account the offer waits
			// by email, and the notice below is the same either way so it does
			// not reveal whether the address is registered (ADR 0012).
			const offer = {
				eventId: event.id,
				eventTitle: event.title,
				inviteeEmail: email,
				invitedBy: user.uid,
				invitedByName: user.displayName ?? "",
				role,
				// The invitee cannot read the event before accepting (GH-791).
				...inviteEventDetails(event),
			};
			if (invited) {
				await sharing.inviteToEvent({ ...offer, inviteeUid: invited.uid });
			} else {
				await sharing.offerInviteByEmail(offer);
			}
		} catch {
			// The user sees the failure and can try again.
			this.error = msg("The invitation could not be saved. Please try again.");
			return;
		} finally {
			this.busy = false;
		}

		// Deliberately outside the `try`: the invitation is already saved, and a
		// failure while refreshing the list must not end up telling the user it
		// was not. Reporting failure for something that did happen invites the
		// obvious reaction — doing it again.
		this.notice = msg("Invitation sent. They join once they accept it.");
		this.offerPush = true;
		const link = buildInvitationLink(window.location.origin, event.id);
		const message = buildInvitationMessage({
			eventTitle: event.title,
			link,
			role,
			to: email,
		});
		this.handoff = {
			subject: message.subject,
			link,
			canShare: typeof navigator.share === "function",
		};
		this.analytics.trackShare({ editable: role === "editor" });
		form.reset();
		await this.#access.load();
	}

	#close(domEvent: Event): void {
		if (!isOwnEvent(domEvent)) return;
		this.open = false;
		this.dispatchEvent(new CustomEvent("planu-share-close"));
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-share-dialog": PlanuShareDialog;
	}
}
