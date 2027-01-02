import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type DecidedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

const formatDay = (date: Date): string =>
	new Intl.DateTimeFormat(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	}).format(date);

const answeredAt = (invite: DecidedInvite): number =>
	(invite.decidedAt ?? invite.createdAt)?.getTime() ?? 0;

/** Accepted and declined only: a removed person has no way back in (ADR 0015). */
const toHistory = (invites: DecidedInvite[]): DecidedInvite[] =>
	invites
		.filter((i) => i.status === "accepted" || i.status === "declined")
		.sort((a, b) => answeredAt(b) - answeredAt(a));

/**
 * The invitations this person already answered (HU-1331), below the pending
 * ones in the inbox. A declined one can go back to pending; an accepted one
 * offers nothing.
 */
@customElement("planu-invite-history")
export class PlanuInviteHistory extends LitElement {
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
			margin: var(--wa-space-s) 0 0;
			padding: 0;
			list-style: none;
		}

		h3,
		h4,
		p {
			margin: 0;
			overflow-wrap: anywhere;
		}

		h3 {
			margin-block-start: var(--wa-space-l);
		}

		/* Lets the button's focus ring show and long labels shrink. */
		wa-callout::part(message) {
			overflow: visible;
			min-inline-size: 0;
		}

		wa-button {
			margin-block-start: var(--wa-space-xs);
			max-inline-size: 100%;
			min-block-size: 44px;
		}

		wa-button::part(button) {
			block-size: auto;
			min-block-size: 44px;
			padding-block: var(--wa-space-2xs);
			white-space: normal;
		}
	`,
	];

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@state() private invites: DecidedInvite[] = [];
	@state() private busyWith = "";
	@state() private error = "";
	/** Keeps the heading, and its focus, once the last row has left. */
	@state() private keepHeading = false;

	/** The account being watched; "" for none, `undefined` before looking. */
	#uid: string | undefined;
	#stop: (() => void) | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		this.requestUpdate();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#unwatch();
		this.#uid = undefined;
	}

	override willUpdate(): void {
		const { sharing, user } = this;
		const uid = sharing && user ? user.uid : "";
		if (uid === this.#uid) return;
		this.#uid = uid;
		this.#unwatch();
		this.invites = [];
		this.busyWith = "";
		this.error = "";
		this.keepHeading = false;
		if (!sharing || !uid) return;
		this.#stop = sharing.watchDecidedInvites?.(uid, (invites) => {
			this.invites = toHistory(invites);
		});
	}

	#unwatch(): void {
		this.#stop?.();
		this.#stop = undefined;
	}

	override render() {
		if (this.invites.length === 0 && !this.keepHeading) return nothing;
		return html`
			<h3 tabindex="-1" @blur=${this.#releaseHeading}>${msg("Invitation history")}</h3>
			${
				this.error
					? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
					: nothing
			}
			<ul class="wa-list-plain">
				${this.invites.map((invite) => this.#renderInvite(invite))}
			</ul>
		`;
	}

	/** A window losing focus also blurs: the heading is still the active one. */
	#releaseHeading(event: FocusEvent): void {
		if (this.shadowRoot?.activeElement === event.target) return;
		this.keepHeading = false;
	}

	#renderInvite(invite: DecidedInvite) {
		const who = invite.invitedByName || msg("Someone");
		const { createdAt, decidedAt, status } = invite;

		return html`<li>
			<wa-callout variant="neutral">
				<h4>${invite.eventTitle}</h4>
				<p>
					${
						invite.role === "editor"
							? msg(str`Invitation from ${who} to edit this plan.`)
							: msg(str`Invitation from ${who} to view this plan.`)
					}
				</p>
				<p><strong>${status === "accepted" ? msg("Accepted") : msg("Declined")}</strong></p>
				${createdAt ? html`<p>${msg(str`Invited on ${formatDay(createdAt)}`)}</p>` : nothing}
				${decidedAt ? html`<p>${msg(str`Answered on ${formatDay(decidedAt)}`)}</p>` : nothing}
				${status === "declined" ? this.#renderReconsider(invite.id) : nothing}
			</wa-callout>
		</li>`;
	}

	#renderReconsider(id: string) {
		return html`<wa-button
			size="s"
			appearance="outlined"
			?disabled=${this.busyWith !== ""}
			@click=${() => this.#reconsider(id)}
		>
			${msg("Move back to pending")}
		</wa-button>`;
	}

	async #reconsider(id: string): Promise<void> {
		const { sharing } = this;
		if (!sharing || this.busyWith) return;

		const uid = this.#uid;
		// Disabling the pressed button drops its focus: a failure gives it back.
		const pressed = this.shadowRoot?.activeElement as HTMLElement | null;
		this.error = "";
		this.busyWith = id;
		// Set before asking: the row can leave before the answer arrives.
		this.keepHeading = true;
		let failed = false;
		try {
			await sharing.undoDeclineInvite(id);
		} catch {
			// The user sees the failure and can try again.
			failed = true;
		}
		// Another account by now: the outcome is not theirs.
		if (uid !== this.#uid) return;
		this.busyWith = "";
		if (!failed) {
			// The row and its button leave the history: the heading keeps the
			// focus, unless the page takes it.
			this.shadowRoot?.querySelector("h3")?.focus();
			this.dispatchEvent(
				new Event("planu-invites-focus-out", { bubbles: true, composed: true }),
			);
			return;
		}
		this.keepHeading = false;
		this.error = msg("That did not work. Please try again.");
		await this.updateComplete;
		pressed?.focus();
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-invite-history": PlanuInviteHistory;
	}
}
