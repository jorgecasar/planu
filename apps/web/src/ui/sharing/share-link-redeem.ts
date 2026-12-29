import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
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
import { eventPath, HOME_PATH, isVerified, SHARE_PATH } from "../auth/guard.js";
import type { NavigateRequest } from "../navigation.js";
import { claimPendingShareLink } from "../pending-share-link.js";
import {
	dropShareLink,
	type ShareLink,
	takeLinkToRedeem,
} from "../share-link-fragment.js";

/**
 * Redeems a pending share link once there is a verified account, then asks the
 * shell for the event's page. The user comes as a property: verifying an email
 * updates the shell's copy, not `userContext`.
 */
export class PlanuShareRedeem extends LitElement {
	// Light DOM: the shell's Web Awesome styles reach it.
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@property({ attribute: false }) user: SessionUser | null | undefined;

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: errorReporterContext, subscribe: true })
	private errorReporter: ErrorReporterPort = noopErrorReporter;

	@state() private failed = false;

	#uid: string | undefined;

	override willUpdate(): void {
		// One account's failure never shows to another.
		if (this.user?.uid !== this.#uid) {
			// The session ended: the next account must not get its link.
			if (this.#uid) dropShareLink();
			this.#uid = this.user?.uid;
			this.failed = false;
		}
		const { sharing, user } = this;
		// Before the gate: an unverified session holds the link too.
		if (user) claimPendingShareLink(user.uid);
		if (!sharing || !user || !isVerified(user)) return;
		// Taking the link before the call is what makes it redeem only once.
		const link = takeLinkToRedeem();
		if (link) void this.#redeem(sharing, link);
	}

	async #redeem(sharing: SharingPort, link: ShareLink): Promise<void> {
		try {
			await sharing.redeemShareLink(link.eventId, link.token);
			this.#navigate({ path: eventPath(link.eventId) });
		} catch (error) {
			this.errorReporter.report(error, "share-link-redeem");
			// The link is spent: its preview page has nothing left to show.
			if (window.location.pathname === SHARE_PATH) {
				this.#navigate({ path: HOME_PATH, replace: true });
			}
			this.failed = true;
		}
	}

	#navigate(detail: NavigateRequest): void {
		this.dispatchEvent(
			new CustomEvent("planu-navigate", {
				detail,
				bubbles: true,
				composed: true,
			}),
		);
	}

	override render() {
		if (!this.failed) return nothing;
		// Plain markup: importing `wa-callout` splits it out of the shell, past
		// the chunk budgets.
		return html`<p
			role="alert"
			style="margin: var(--wa-space-m) var(--wa-space-l) 0"
		>
			${msg("We couldn't open the shared plan. The link may have expired or been turned off, or the plan may be full.")}
		</p>`;
	}
}

// Not `@customElement`: the dev server can load a module twice.
if (!customElements.get("planu-share-redeem")) {
	customElements.define("planu-share-redeem", PlanuShareRedeem);
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-share-redeem": PlanuShareRedeem;
	}
}
