import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";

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
import { parseInvitee } from "../../domain/invitee.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { ConnectivityController } from "../connectivity-controller.js";
import "../notifications/push-ask-card.js";
import { AccessList, type Person } from "./access-list.js";
import { renderOwner, renderPerson } from "./access-rows.js";
import { inviteByEmail } from "./email-invite.js";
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
	renderInviteForm,
	renderOffers,
	renderRestoreActions,
} from "./share-dialog-sections.js";
import type { ShareLinkSection } from "./share-link-section.js";
import { inviteByUsername } from "./username-invite.js";

/** By name, so another control added to the form is never taken for it. */
const INVITE_FIELD = 'wa-input[name="email"]';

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
			if (clearNotice) this.notice = "";
		},
	});

	/** Loaded on first open: it keeps this chunk, fetched per card, in budget. */
	#link: ShareLinkSection | undefined;

	/** Inviting; the actions on a person keep their own flag. */
	@state() private busy = false;
	/** Why the last invite was refused; shown next to its field. */
	@state() private fieldError = "";
	@state() private notice = "";
	@state() private inviteTyped = false;
	#busyHold = new BusyHoldController(this);

	/**
	 * What the owner can send to the person just invited. planu mails nobody
	 * (ADR 0012): this is the owner's own share sheet or clipboard.
	 */
	@state() private handoff:
		| { subject: string; link: string; canShare: boolean }
		| undefined;

	@state() private copy: "copied" | "failed" | undefined;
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
			this.fieldError = "";
			this.notice = "";
			this.handoff = undefined;
			this.copy = undefined;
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

	override updated(changed: Map<string, unknown>): void {
		const unsent = this.open && this.inviteTyped;
		this.#busyHold.set(this.busy || this.#actions.busy || unsent);
		if (changed.has("fieldError")) void this.#markInnerInput();
	}

	/**
	 * `wa-input` does not forward `aria-invalid` to the `<input>` in its shadow
	 * root, which is the one a screen reader is on.
	 */
	async #markInnerInput(): Promise<void> {
		const field =
			this.shadowRoot?.querySelector<HTMLElementTagNameMap["wa-input"]>(
				INVITE_FIELD,
			);
		if (!field) return;
		await field.updateComplete;
		const input = field.shadowRoot?.querySelector("input");
		if (this.fieldError) input?.setAttribute("aria-invalid", "true");
		else input?.removeAttribute("aria-invalid");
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
		this.inviteTyped = false;
	}

	#renderBody(user: SessionUser) {
		const { online } = this.#network;
		const pending = this.busy || this.#actions.busy;

		return html`
			${
				online
					? nothing
					: html`<wa-callout variant="neutral" data-offline>
							${msg("You are offline. Inviting, changing access and sending invitations need a connection.")}
						</wa-callout>`
			}
			${this.#link?.render(online)}
			${this.#renderInvite(online)}
			${this.#renderAccess(user, pending, online)}
			${this.offerPush ? html`<planu-push-ask-card></planu-push-ask-card>` : nothing}
		`;
	}

	#renderInvite(online: boolean) {
		return html`
			<h3>${msg("Or a person")}</h3>
			${
				this.notice
					? html`<wa-callout variant="success" role="status">${this.notice}</wa-callout>`
					: nothing
			}
			${renderInviteForm({
				error: this.fieldError,
				// Not while sending: a disabled button drops focus to the page.
				disabled: this.#actions.busy || !online,
				loading: this.busy,
				onSubmit: this.#onInvite,
				onInput: this.#onInviteInput,
			})}
			${renderHandoff(this.handoff, this.copy, this.#shareLink, this.#copyLink)}
		`;
	}

	#renderAccess(user: SessionUser, pending: boolean, online: boolean) {
		const actions = this.#actions;

		return html`
			<h3 tabindex="-1">${msg("Who has access")}</h3>
			${
				actions.error
					? html`<wa-callout variant="danger" role="alert">${actions.error}</wa-callout>`
					: nothing
			}
			<div class="live" role="status">${actions.announcement}</div>
			${renderRestoreActions(actions, pending || !online)}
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
		`;
	}

	readonly #retryLoad = (): void => {
		this.#access.reset();
		void this.#access.load();
	};

	readonly #copyLink = async (): Promise<void> => {
		const { handoff } = this;
		if (!handoff) return;
		// Each attempt starts unconfirmed: a copy that worked earlier says
		// nothing about this one.
		this.copy = undefined;
		try {
			await navigator.clipboard.writeText(handoff.link);
			this.copy = "copied";
		} catch {
			// The user sees the failure and can try again.
			this.copy = "failed";
		}
	};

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

	readonly #clearFieldError = (): void => {
		this.fieldError = "";
	};

	readonly #onInviteInput = (domEvent: Event): void => {
		this.inviteTyped = Boolean((domEvent.target as HTMLInputElement).value);
		this.#clearFieldError();
	};

	readonly #onInvite = async (domEvent: SubmitEvent): Promise<void> => {
		domEvent.preventDefault();
		if (this.busy || this.#actions.busy || !this.#network.online) return;

		const { sharing, user } = this;
		if (!sharing || !user) return;
		// Captured before any await: by the time the write resolves Lit has
		// re-rendered and `domEvent.target` is null.
		const form = domEvent.target as HTMLFormElement;
		const data = new FormData(form);
		const invitee = parseInvitee(String(data.get("email") ?? ""));
		const role = data.get("role") === "editor" ? "editor" : "viewer";

		this.#clearMessages();
		if (invitee.kind === "invalid") {
			this.#refuse(form, msg("Enter an email address or a username."));
			return;
		}

		this.busy = true;
		const refusal =
			invitee.kind === "email"
				? await this.#sendByEmail(sharing, user, invitee.email, role)
				: await this.#sendByUsername(sharing, invitee.username, role);
		this.busy = false;
		if (refusal) {
			this.#refuse(form, refusal);
			return;
		}

		// Outside the send: the invitation is saved, and a failure while
		// refreshing the list must not tell the user it was not.
		this.notice = msg("Invitation sent. They join once they accept it.");
		if (invitee.kind === "email") this.#offerHandoff(invitee.email, role);
		this.#clearForm(form);
		await this.#access.load();
	};

	#clearMessages(): void {
		this.#actions.clearError();
		this.#clearFieldError();
		this.notice = "";
		this.handoff = undefined;
		this.copy = undefined;
	}

	/** Back to the field, where the reason is now written. */
	#refuse(form: HTMLFormElement, reason: string): void {
		this.fieldError = reason;
		void this.updateComplete.then(() =>
			form.querySelector<HTMLElement>(INVITE_FIELD)?.focus(),
		);
	}

	async #sendByEmail(
		sharing: SharingPort,
		user: SessionUser,
		email: string,
		role: EventRole,
	): Promise<string | undefined> {
		try {
			return await inviteByEmail(sharing, {
				event: this.event,
				user,
				email,
				role,
				atCapacity: () => this.#atCapacity(),
			});
		} catch {
			// The user sees the failure and can try again.
			return msg("The invitation could not be saved. Please try again.");
		}
	}

	async #sendByUsername(
		sharing: SharingPort,
		username: string,
		role: EventRole,
	): Promise<string | undefined> {
		if (this.#atCapacity()) {
			return msg("This plan has reached its limit of guests.");
		}
		return inviteByUsername(sharing, this.errorReporter, {
			eventId: this.event.id,
			username,
			role,
		});
	}

	#offerHandoff(email: string, role: EventRole): void {
		this.offerPush = true;
		const link = buildInvitationLink(window.location.origin, this.event.id);
		const message = buildInvitationMessage({
			eventTitle: this.event.title,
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
	}

	#clearForm(form: HTMLFormElement): void {
		form.reset();
		// Web Awesome resets to `null`, not to an empty string.
		const input =
			form.querySelector<HTMLElementTagNameMap["wa-input"]>(INVITE_FIELD);
		if (input) input.value = "";
		this.inviteTyped = false;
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
