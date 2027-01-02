/** Stateless pieces of the share dialog. */
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";

import { msg } from "@lit/localize";
import { html, nothing } from "lit";
import type { AccessList } from "./access-list.js";
import { roleName } from "./access-rows.js";
import type { PersonActionsController } from "./person-actions-controller.js";

/** One field for both ways of naming a person. */
export function renderInviteForm({
	error,
	disabled,
	loading,
	onSubmit,
	onInput,
}: {
	error: string;
	disabled: boolean;
	loading: boolean;
	onSubmit: (domEvent: SubmitEvent) => void;
	onInput: (domEvent: Event) => void;
}) {
	return html`<form @submit=${onSubmit}>
		<wa-input
			name="email"
			inputmode="email"
			autocomplete="off"
			autocapitalize="none"
			spellcheck="false"
			label=${msg("Invite by email or username")}
			required
			enterkeyhint="done"
			aria-invalid=${error ? "true" : "false"}
			aria-describedby=${error ? "invite-error" : nothing}
			@input=${onInput}
		>
			${
				// In the hint slot, so the message is the field's description.
				error
					? html`<wa-callout id="invite-error" slot="hint" variant="danger" role="alert">${error}</wa-callout>`
					: nothing
			}
		</wa-input>
		<wa-select
			name="role"
			label=${msg("Role")}
			hint=${msg("Can view: see the plan. Can edit: also change its details. Neither can invite, remove people or delete the plan.")}
			value="viewer"
		>
			<wa-option value="viewer">${roleName("viewer")}</wa-option>
			<wa-option value="editor">${roleName("editor")}</wa-option>
		</wa-select>
		<wa-button
			type="submit"
			variant="brand"
			?disabled=${disabled}
			?loading=${loading}
		>
			${msg("Invite")}
		</wa-button>
	</form>`;
}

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
	copy: "copied" | "failed" | undefined,
	onShare: () => void,
	onCopy: () => void,
) {
	if (!handoff) return nothing;

	// One element for both roles, so keyboard focus survives the fallback.
	const { canShare } = handoff;
	return html`
		<p>${msg("planu does not send emails: send them the link yourself.")}</p>
		${
			copy === "failed"
				? html`<wa-callout variant="danger" role="alert">${msg("The link could not be copied.")}</wa-callout>`
				: nothing
		}
		<div class="handoff wa-cluster">
			<div class="actions wa-cluster">
				<wa-button
					data-action=${canShare ? "share" : "copy"}
					@click=${canShare ? onShare : onCopy}
				>
					${canShare ? msg("Share") : msg("Copy link")}
				</wa-button>
				<span role="status">${copy === "copied" ? msg("Link copied.") : nothing}</span>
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
					<span class="offer-email">${offer.inviteeEmail}</span>
					<span>${roleName(offer.role)}</span>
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
