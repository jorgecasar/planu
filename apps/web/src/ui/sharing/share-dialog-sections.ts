/** Stateless pieces of the share dialog. */
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";

import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import type { AccessList } from "./access-list.js";
import type { PersonActionsController } from "./person-actions-controller.js";

export function renderRestoreActions(
	actions: PersonActionsController,
	disabled: boolean,
) {
	return html`
		${
			actions.reinvite
				? html`<wa-button
						class="live"
						data-action="reinvite"
						size="s"
						appearance="outlined"
						?disabled=${disabled}
						@click=${() => void actions.reinviteRemoved()}
					>
						${msg("Invite again")}
					</wa-button>`
				: nothing
		}
		${
			actions.undoCancel
				? html`<wa-button
						class="live"
						data-action="undo-cancel"
						size="s"
						appearance="outlined"
						?disabled=${disabled}
						@click=${() => void actions.undoCancelInvite()}
					>
						${msg("Undo")}
					</wa-button>`
				: nothing
		}
	`;
}

export function renderHandoff(
	handoff: { canShare: boolean } | undefined,
	copied: boolean,
	onShare: () => void,
	onCopy: () => void,
) {
	if (!handoff) return nothing;

	// One element for both roles, so keyboard focus survives the fallback.
	const { canShare } = handoff;
	return html`
		<p>${msg("planu does not send emails: send them the link yourself.")}</p>
		<div class="handoff wa-cluster">
			<div class="actions wa-cluster">
				<wa-button
					data-action=${canShare ? "share" : "copy"}
					@click=${canShare ? onShare : onCopy}
				>
					${canShare ? msg("Share") : msg("Copy link")}
				</wa-button>
				<span role="status">${copied ? msg("Link copied.") : nothing}</span>
			</div>
		</div>
	`;
}

/** Whoever signs up with the address can claim an offer (GH-192). */
export function renderOffers(
	offers: AccessList["offers"],
	disabled: boolean,
	onWithdraw: (id: string) => void,
) {
	if (offers.length === 0) return nothing;

	return html`<h3>${msg("Offers by email")}</h3>
		<ul class="wa-list-plain">
			${offers.map(
				(offer) => html`<li>
					<span>${offer.inviteeEmail}</span>
					<span>${offer.role === "editor" ? msg("Editor") : msg("Viewer")}</span>
					<wa-button
						data-action="withdraw-offer"
						size="s"
						appearance="outlined"
						?disabled=${disabled}
						@click=${() => onWithdraw(offer.id)}
					>
						${msg("Withdraw offer")}
					</wa-button>
				</li>`,
			)}
		</ul>`;
}

/**
 * Three different things, told apart. Saying "only you" while the list is
 * still resolving told the owner of a twenty-guest event that it was shared
 * with nobody.
 */
export function renderAccessStatus(access: AccessList, onRetry: () => void) {
	return html`
		${
			access.failed
				? html`<wa-callout variant="danger" role="alert" data-load-error>
						${msg("The list of people could not be loaded.")}
						<wa-button
							data-action="retry-load"
							size="s"
							appearance="outlined"
							@click=${onRetry}
						>
							${msg("Try again")}
						</wa-button>
					</wa-callout>`
				: access.loading
					? html`<p class="empty">${msg("Loading…")}</p>`
					: access.people.length === 0
						? html`<p class="empty">${msg("Only you, for now.")}</p>`
						: nothing
		}
		${
			access.incomplete
				? html`<wa-callout variant="warning" role="status">
						${msg("Pending invitations could not be loaded, so this list may be incomplete.")}
					</wa-callout>`
				: nothing
		}
	`;
}
