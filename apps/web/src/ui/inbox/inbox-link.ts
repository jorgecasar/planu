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
import { INBOX_PATH } from "../auth/guard.js";
import { ReceivedInvitesController } from "../sharing/received-invites-controller.js";

/**
 * The way to the inbox from the header, with how many invitations wait there
 * (GH-804).
 *
 * Lazy, with the page, in the chunk of `inbox.ts`. A plain link: the router
 * already turns a same-origin click into a client-side navigation.
 *
 * An unverified account is sent to its profile and cannot read invitations
 * (`isVerified()` in `firestore.rules`), so it gets no link and no listen.
 */
@customElement("planu-inbox-link")
export class PlanuInboxLink extends LitElement {
	/** Light DOM, like `install-toast.ts`: `app-shell`'s shadow root already
	 * carries the shared Web Awesome sheets, and importing `webAwesomeStyles`
	 * here made Rollup regroup the shared code. Its few rules ride in the
	 * template, scoped by its tag. */
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@consume({ context: sharingContext, subscribe: true })
	private sharing: SharingPort | undefined;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	/** `undefined` until the watch answers. */
	@state() private count: number | undefined;

	/** Some invitation was pending since the page loaded: going to none is news. */
	#hadSome = false;

	constructor() {
		super();
		new ReceivedInvitesController(
			this,
			() => [this.sharing, this.#verified() ? this.user : null],
			(invites) => {
				this.count = invites?.length;
			},
		);
	}

	#verified(): boolean {
		const { user } = this;
		return !!user && (user.email === null || user.emailVerified);
	}

	override render() {
		if (!this.#verified()) return nothing;
		const count = this.count ?? 0;
		if (count > 0) this.#hadSome = true;

		return html`<style>
				planu-inbox-link {
					margin-inline-start: auto;
				}
				planu-inbox-link a {
					display: inline-flex;
					align-items: center;
					gap: var(--wa-space-2xs);
				}
				planu-inbox-link .count {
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
			<a href=${INBOX_PATH}>
				${msg("Inbox")}
				${
					count > 0
						? html`<span class="count" aria-hidden="true">${count}</span>
								<span class="wa-visually-hidden">${msg(str`Pending invitations: ${count}`)}</span>`
						: nothing
				}
			</a>
			<span class="wa-visually-hidden" role="status">${this.#announcement(count)}</span>
		`;
	}

	/**
	 * What the live region says. Nothing while no invitation has ever waited,
	 * so an empty inbox is not announced on every page load.
	 */
	#announcement(count: number): string {
		if (this.count === undefined) return "";
		if (count > 0) return msg(str`Pending invitations: ${count}`);
		return this.#hadSome ? msg("No pending invitations") : "";
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-inbox-link": PlanuInboxLink;
	}
}
