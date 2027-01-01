import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { userContext } from "../../application/context.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { formatEventDates } from "../../domain/format-dates.js";
import { neighbourIds } from "../../domain/neighbour-ids.js";
import type { NavigateRequest } from "../navigation.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import "../notifications/push-ask-card.js";
// The inbox page creates it by hand, as this list: same chunk.
import "./invite-history.js";
import { ReceivedInvitesController } from "./received-invites-controller.js";
import { withUsername } from "./with-username.js";

/** Undated ones (older, or not yet stamped by the server) go last. */
const newestFirst = (a: ReceivedInvite, b: ReceivedInvite): number =>
	(b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);

/** The last answer given here, and what can still be done about it. */
type Outcome = { invite: ReceivedInvite; accepted: boolean };

/**
 * Invitations waiting on this person: above their own events, and as the list
 * of the inbox page (GH-804).
 *
 * `highlight` is the invitation a notice pointed at (HU-958): it is marked,
 * scrolled to and focused once, and `planu-invites-change` says whether it was
 * `found`, is `gone`, or neither (none asked for, or answered right here).
 */
@customElement("planu-invitations-inbox")
export class PlanuInvitationsInbox extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
		}

		ul {
			display: flex;
			flex-direction: column;
			gap: var(--wa-space-m);
			margin: 0 0 var(--wa-space-l);
			padding: 0;
			list-style: none;
		}

		h3,
		p {
			margin: 0;
			overflow-wrap: anywhere;
		}

		h3 {
			margin-block-end: var(--wa-space-2xs);
		}

		.details {
			margin-block-start: var(--wa-space-xs);
			font-size: var(--wa-font-size-s);
		}

		/* Focused only by code (tabindex -1): the brand border already marks it. */
		li:focus {
			outline: none;
		}

		li[aria-current="true"] wa-callout {
			border-color: var(--wa-color-brand-border-loud);
			border-width: var(--wa-border-width-l);
		}

		.outcome {
			margin-block-end: var(--wa-space-l);
		}

		.actions {
			display: flex;
			gap: var(--wa-space-xs);
			margin-block-start: var(--wa-space-xs);
		}
	`,
	];

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	@property() highlight = "";

	@state() private busyWith = "";
	@state() private error = "";
	@state() private offerPush = false;
	@state() private outcome: Outcome | undefined;
	@state() private invites: ReceivedInvite[] = [];
	@state() private usernames: ReadonlyMap<string, string> = new Map();

	/** Inviters already looked up, so each snapshot does not read them again. */
	readonly #lookedUp = new Set<string>();

	/** The watch has answered for this session: an empty list is then a fact. */
	#answered = false;
	#highlightFocused = false;
	#highlightDecided = false;

	constructor() {
		super();
		new ReceivedInvitesController(
			this,
			() => [this.sharing, this.user],
			(invites) => {
				this.#answered = invites !== undefined;
				// Another account, or none: the last answer was not theirs.
				if (!this.#answered) {
					this.outcome = undefined;
					this.error = "";
				}
				this.invites = [...(invites ?? [])].sort(newestFirst);
				void this.#loadUsernames();
			},
		);
	}

	async #loadUsernames(): Promise<void> {
		const { sharing } = this;
		const uids = [
			...new Set(this.invites.flatMap((i) => i.invitedBy || [])),
		].filter((uid) => !this.#lookedUp.has(uid));
		if (!sharing || uids.length === 0) return;

		for (const uid of uids) this.#lookedUp.add(uid);
		try {
			const profiles = await sharing.findProfiles(uids);
			const found = [...profiles].flatMap(([uid, { username }]) =>
				username ? [[uid, username] as const] : [],
			);
			this.usernames = new Map([...this.usernames, ...found]);
		} catch (error) {
			// The names on the invitations still show; the next snapshot retries.
			for (const uid of uids) this.#lookedUp.delete(uid);
			this.errorReporter.report(error, "sharing-reload");
		}
	}

	override updated(changed: Map<string, unknown>): void {
		this.#focusHighlight();
		// The listing hides its "no events yet" while an invitation waits
		// (GH-791): an invitation right above "you have no events" reads as a
		// contradiction.
		// Only once the watch has answered: a page that says "nothing waiting"
		// before then would be guessing (GH-804).
		if (!changed.has("invites") || !this.#answered) return;
		this.dispatchEvent(
			new CustomEvent("planu-invites-change", {
				detail: {
					count: this.invites.length,
					highlight: this.#highlightState(),
				},
				bubbles: true,
				composed: true,
			}),
		);
	}

	#highlightState(): "found" | "gone" | "" {
		if (!this.highlight) return "";
		if (this.invites.some((i) => i.id === this.highlight)) return "found";
		return this.#highlightDecided ? "" : "gone";
	}

	#focusHighlight(): void {
		if (!this.highlight || this.#highlightFocused) return;
		const item = this.renderRoot.querySelector<HTMLElement>(
			`li[data-invite="${CSS.escape(this.highlight)}"]`,
		);
		if (!item) return;
		this.#highlightFocused = true;
		item.scrollIntoView({ block: "center" });
		item.focus({ preventScroll: true });
	}

	override render() {
		const { invites } = this;
		return html`
			${
				this.error
					? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
					: nothing
			}
			${this.#renderOutcome()}
			${
				invites.length > 0
					? html`<ul class="wa-list-plain">
							${invites.map((invite) => this.#renderInvite(invite))}
						</ul>`
					: nothing
			}
			${this.#offerPushCard() ? html`<planu-push-ask-card></planu-push-ask-card>` : nothing}
		`;
	}

	#renderOutcome() {
		const { outcome } = this;
		if (!outcome) return nothing;
		const { invite, accepted } = outcome;
		const title = invite.eventTitle;

		return html`<div class="outcome wa-cluster">
			<span role="status">
				${accepted ? msg(str`You joined “${title}”.`) : msg(str`You declined “${title}”.`)}
			</span>
			<wa-button
				size="s"
				appearance="outlined"
				?disabled=${this.busyWith !== ""}
				@click=${() => (accepted ? this.#openEvent(invite) : this.#undoDecline(invite))}
			>
				${accepted ? msg("Open plan") : msg("Undo")}
			</wa-button>
		</div>`;
	}

	#openEvent(invite: ReceivedInvite): void {
		this.dispatchEvent(
			new CustomEvent<NavigateRequest>("planu-navigate", {
				detail: { path: `/app/events/${encodeURIComponent(invite.eventId)}` },
				bubbles: true,
				composed: true,
			}),
		);
	}

	async #undoDecline(invite: ReceivedInvite): Promise<void> {
		const { sharing } = this;
		if (!sharing || this.busyWith) return;

		this.error = "";
		this.busyWith = invite.id;
		try {
			await sharing.undoDeclineInvite(invite.id);
			this.outcome = undefined;
		} catch {
			// The user sees the failure and can try again.
			this.error = msg("That did not work. Please try again.");
		} finally {
			this.busyWith = "";
		}
	}

	// The inbox page has no shadow root and already carries the card, so the
	// list must not add a second one; `closest` reaches the page for that reason.
	#offerPushCard(): boolean {
		const page = this.closest("planu-inbox-page");
		return this.offerPush && !page?.querySelector("planu-push-ask-card");
	}

	#renderInvite(invite: ReceivedInvite) {
		const who = withUsername(
			invite.invitedByName || msg("Someone"),
			this.usernames.get(invite.invitedBy ?? ""),
		);
		const busy = this.busyWith === invite.id;
		const marked = invite.id === this.highlight;

		return html`
			<li
				data-invite=${invite.id}
				aria-current=${ifDefined(marked ? "true" : undefined)}
				tabindex="-1"
			>
				<wa-callout variant="neutral">
					${
						marked
							? html`<p><strong>${msg("From your notification")}</strong></p>`
							: nothing
					}
					<h3>${invite.eventTitle}</h3>
					<p>
						${
							invite.role === "editor"
								? msg(str`${who} invited you to edit this plan.`)
								: msg(str`${who} invited you to see this plan.`)
						}
					</p>
					<div class="details">
						<p>${this.#when(invite)}</p>
						${
							invite.eventLocation
								? html`<p>${invite.eventLocation}</p>`
								: nothing
						}
					</div>
					<div class="actions">
						<wa-button
							variant="brand"
							?disabled=${busy}
							@click=${() => this.#accept(invite)}
						>
							${msg("Accept")}
						</wa-button>
						<wa-button
							appearance="plain"
							?disabled=${busy}
							@click=${() => this.#decline(invite)}
						>
							${msg("Decline")}
						</wa-button>
					</div>
				</wa-callout>
			</li>
		`;
	}

	/**
	 * From the copy on the invitation: the invitee cannot read the event yet.
	 * An older invitation carries no copy and reads the same as an event with
	 * no date, which is the honest answer for both.
	 */
	#when(invite: ReceivedInvite): string {
		const { eventStartDate: start, eventEndDate: end } = invite;
		if (!start && !end) return msg("No date yet");
		return formatEventDates(start, end, invite.eventAllDay ?? true);
	}

	async #accept(invite: ReceivedInvite): Promise<void> {
		const email = this.user?.email ?? undefined;
		const accepted = await this.#run(invite, (sharing) =>
			sharing.acceptInvite(invite, email),
		);
		if (!accepted) return;
		this.offerPush = true;
		this.outcome = { invite, accepted: true };
	}

	async #decline(invite: ReceivedInvite): Promise<void> {
		const declined = await this.#run(invite, (sharing) =>
			sharing.declineInvite(invite.id),
		);
		if (declined) this.outcome = { invite, accepted: false };
	}

	async #run(
		invite: ReceivedInvite,
		action: (sharing: SharingPort) => Promise<void>,
	): Promise<boolean> {
		const { sharing } = this;
		if (!sharing || this.busyWith) return false;

		this.error = "";
		// Disabling the buttons while it runs drops the focus from the one
		// pressed: on failure it goes back there, to try again.
		const pressed = this.shadowRoot?.activeElement as HTMLElement | null;
		this.busyWith = invite.id;
		// Set before the write: the watch can drop it before the action resolves.
		const marked = invite.id === this.highlight;
		if (marked) this.#highlightDecided = true;
		const neighbours = neighbourIds(
			this.invites.map((i) => i.id),
			invite.id,
		);
		try {
			await action(sharing);
		} catch {
			// The user sees the failure and can try again.
			this.error = msg("That did not work. Please try again.");
			this.busyWith = "";
			if (marked) this.#highlightDecided = false;
			await this.updateComplete;
			pressed?.focus();
			return false;
		}
		// Decided: the buttons stay locked until the watch drops the invitation
		// (or the wait runs out), so a slow watch cannot take a second click.
		try {
			await this.#focusAfterDecision(invite.id, [
				neighbours.next,
				neighbours.previous,
			]);
		} finally {
			this.busyWith = "";
		}
		return true;
	}

	/**
	 * A decided invitation leaves the list, and the button that held the focus
	 * with it. The focus goes to the invitation that took its place, else the
	 * one before; with none left, `planu-invites-focus-out` lets the page put it
	 * somewhere that still exists (GH-804). The list repaints when the watch
	 * reports the write, usually at once; if it has not after `frames`
	 * repaints, the focus is left alone rather than moved from under the person.
	 */
	async #focusAfterDecision(
		id: string,
		candidates: (string | undefined)[],
		frames = 600,
	): Promise<void> {
		for (let i = 0; this.invites.some((x) => x.id === id); i++) {
			if (i >= frames) return;
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		await this.updateComplete;
		const target = candidates.find(
			(c) => c !== undefined && this.invites.some((x) => x.id === c),
		);
		const button = target
			? this.renderRoot.querySelector<HTMLElement>(
					`li[data-invite="${CSS.escape(target)}"] wa-button`,
				)
			: null;
		if (button) {
			button.focus();
			return;
		}
		this.dispatchEvent(
			new Event("planu-invites-focus-out", { bubbles: true, composed: true }),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-invitations-inbox": PlanuInvitationsInbox;
	}
}
