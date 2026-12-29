import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { isVerified } from "../auth/guard.js";
import { ReceivedInvitesController } from "../sharing/received-invites-controller.js";

/**
 * What `planu-inbox-change` tells the shell, in words: the invitations that
 * wait, empty without any, and what to announce, empty while there is no news.
 */
export type InboxChange = { pending: string; status: string };

const pendingText = (count: number): string =>
	msg(str`Pending invitations: ${count}`);

/**
 * How many invitations wait, inside the shell's Inbox link (GH-804, HU-1179).
 * The link navigates: another one here would nest two controls.
 *
 * Each change also goes to the shell (`planu-inbox-change`), which announces
 * it from its live region.
 *
 * Lazy, with the page, in the chunk of `inbox.ts`.
 *
 * An unverified account cannot read invitations (`isVerified()` in
 * `firestore.rules`), so this neither listens nor shows anything for it.
 */
@customElement("planu-inbox-link")
export class PlanuInboxLink extends LitElement {
	/** Light DOM, like `install-toast.ts`: `app-shell`'s shadow root already
	 * carries the shared Web Awesome sheets, and importing `webAwesomeStyles`
	 * here made Rollup regroup the shared code; so did `wa-badge`. Its few rules
	 * ride in the template. */
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	/** `undefined` until the watch answers, and without a verified session. */
	@state() private count: number | undefined;

	constructor() {
		super();
		new ReceivedInvitesController(
			this,
			() => [
				this.sharing,
				this.user && isVerified(this.user) ? this.user : null,
			],
			(invites) => {
				this.count = invites?.length;
			},
		);
	}

	override updated(changed: Map<string, unknown>): void {
		if (!changed.has("count")) return;
		const pending = this.count ? pendingText(this.count) : "";
		// Going from some to none is news; an inbox already empty on load is not.
		const emptied = this.count === 0 && changed.get("count");
		const status = emptied ? msg("No pending invitations") : pending;
		this.dispatchEvent(
			new CustomEvent<InboxChange>("planu-inbox-change", {
				detail: { pending, status },
			}),
		);
	}

	override render() {
		if (!this.count) return nothing;

		return html`<style>
				planu-inbox-link .count {
					display: inline-block;
					min-inline-size: 1.5em;
					padding-inline: var(--wa-space-2xs);
					border-radius: var(--wa-border-radius-pill);
					background: var(--wa-color-brand-fill-loud);
					color: var(--wa-color-brand-on-loud);
					font-size: var(--wa-font-size-xs);
					font-weight: var(--wa-font-weight-semibold);
					text-align: center;
				}
			</style>
			<span class="count" aria-hidden="true">${this.count}</span>
			<span class="wa-visually-hidden">${pendingText(this.count)}</span>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-inbox-link": PlanuInboxLink;
	}
}
