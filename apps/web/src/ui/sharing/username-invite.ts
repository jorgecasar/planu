import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";

import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import {
	type SharingPort,
	sharingContext,
	type UsernameInvite,
} from "../../application/ports/sharing.js";
import type { EventRole } from "../../domain/event.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

type Outcome = UsernameInvite["kind"] | "failed";

const refusalText = (outcome: Exclude<Outcome, "ok">): string => {
	switch (outcome) {
		case "not-found":
			return msg("No one has that username.");
		case "has-access":
			return msg("That person already has access to this plan.");
		case "daily-limit":
			return msg(
				"You have reached today's limit of invitations by username. Try again tomorrow.",
			);
		case "invalid":
			return msg(
				"That username cannot be invited. Check how it is written; you cannot invite yourself.",
			);
		case "failed":
			return msg("The invitation could not be saved. Please try again.");
	}
};

/**
 * Invite to a plan by username. Fires `planu-username-invited` once the
 * invitation is saved.
 */
@customElement("planu-username-invite")
export class PlanuUsernameInvite extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		form {
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			gap: var(--wa-space-s);
			margin-block-end: var(--wa-space-l);
		}

		form > wa-button {
			justify-self: start;
		}

		/* Keeps a whole role name readable. */
		wa-select {
			min-inline-size: 9rem;
		}

		[role="status"]:empty {
			display: none;
		}
	`,
	];

	@property({ attribute: false }) eventId = "";

	/** False while offline, busy or at the guest limit. */
	@property({ type: Boolean }) canSend = false;

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	@state() private sending = false;
	@state() private outcome: Outcome | undefined;

	override render() {
		const { outcome } = this;
		return html`
			<form @submit=${this.#onSubmit}>
				<wa-input
					name="username"
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					label=${msg("Invite by username")}
					required
					enterkeyhint="done"
				></wa-input>
				${
					outcome && outcome !== "ok"
						? html`<wa-callout variant="danger" role="alert">${refusalText(outcome)}</wa-callout>`
						: nothing
				}
				<div role="status">${
					outcome === "ok"
						? msg("Invitation sent. They join once they accept it.")
						: nothing
				}</div>
				<wa-select name="role" label=${msg("Role for username")} value="viewer">
					<wa-option value="viewer">${msg("Viewer")}</wa-option>
					<wa-option value="editor">${msg("Editor")}</wa-option>
				</wa-select>
				<wa-button type="submit" variant="brand" ?disabled=${!this.canSend || this.sending}>
					${msg("Invite username")}
				</wa-button>
			</form>
		`;
	}

	async #onSubmit(domEvent: SubmitEvent): Promise<void> {
		domEvent.preventDefault();
		if (!this.canSend || this.sending) return;

		// Captured before any await: `target` is null after it.
		const form = domEvent.target as HTMLFormElement;
		const data = new FormData(form);
		const username = String(data.get("username") ?? "")
			.trim()
			.replace(/^@/, "");
		if (!username) return;
		const role = data.get("role") === "editor" ? "editor" : "viewer";

		this.outcome = await this.#invite(username, role);
		if (this.outcome !== "ok") return;
		form.reset();
		// Web Awesome resets to `null`, not to an empty string.
		const input = form.querySelector("wa-input");
		if (input) input.value = "";
		this.dispatchEvent(new CustomEvent("planu-username-invited"));
	}

	async #invite(username: string, role: EventRole): Promise<Outcome> {
		const { sharing, eventId } = this;
		if (!sharing) return "failed";

		this.outcome = undefined;
		this.sending = true;
		try {
			const { kind } = await sharing.inviteByUsername(eventId, username, role);
			return kind;
		} catch (error) {
			this.errorReporter.report(error, "username-invite");
			return "failed";
		} finally {
			this.sending = false;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-username-invite": PlanuUsernameInvite;
	}
}
