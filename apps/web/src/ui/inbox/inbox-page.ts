import { msg, str } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";

/**
 * The inbox (GH-804): the invitations waiting on this person, each answered
 * from here with `<planu-invitations-inbox>`.
 *
 * The answered ones follow, in `<planu-invite-history>` (HU-1331).
 *
 * No read or unread state: an invitation has no field to
 * hold one, and `firestore.rules` lets the invitee write nothing to it but the
 * decision. A decided invitation already leaves the list, so everything here
 * is, in effect, unread. Recent notices other than invitations do not exist
 * yet either.
 *
 * Its route loads the listing's chunk (see `inbox.ts`), which defines the
 * list. Importing the list here instead, or `webAwesomeStyles` or a Web
 * Awesome component, made Rollup split it and the shared Web Awesome code
 * into new chunks, over budget. So the list is created by hand, not by tag in
 * the template (`lint:lit` asks for an import of every tag a template names),
 * nothing spins while it loads (`aria-busy` says so instead, and the answer
 * usually comes from the local cache at once), and the page renders in light
 * DOM, into the shell's shadow root that already carries the shared sheets,
 * with its few rules in the template, scoped by its tag (as
 * `install-toast.ts`).
 */
@customElement("planu-inbox-page")
export class PlanuInboxPage extends LitElement {
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	/** How many wait, as the list reports; `undefined` until it has an answer. */
	@state() private count: number | undefined;

	/** The invitation the notice pointed at (HU-958), as the list reports it. */
	@state() private target: "found" | "gone" | "" = "";

	/** The invitation list, created by hand: see above. */
	readonly #list = document.createElement("planu-invitations-inbox");

	/** Offers the invitation notice (HU-955); by hand too. */
	readonly #pushAsk = document.createElement("planu-push-ask-card");

	/** The answered ones (HU-1331), by hand too. */
	readonly #history = document.createElement("planu-invite-history");

	constructor() {
		super();
		this.#history.addEventListener("planu-invites-focus-out", () =>
			this.#heading()?.focus(),
		);
		this.#pushAsk.addEventListener("planu-push-ask-close", () =>
			this.#heading()?.focus(),
		);
		const invite = new URLSearchParams(window.location.search).get("invite");
		if (invite?.trim()) this.#list.setAttribute("highlight", invite);
		this.#list.addEventListener("planu-invites-change", (event) => {
			const { detail } = event as CustomEvent<{
				count: number;
				highlight?: "found" | "gone" | "";
			}>;
			this.count = detail.count;
			this.target = detail.highlight ?? "";
		});
		this.#list.addEventListener("planu-invites-focus-out", () =>
			this.#heading()?.focus(),
		);
	}

	#heading(): HTMLElement | null {
		return this.querySelector("h2");
	}

	override firstUpdated(): void {
		// A new page: the focus starts at its title, not left on the link.
		this.#heading()?.focus();
	}

	/** Part of the title, so it is read along with it. */
	#renderCount() {
		const { count } = this;
		if (!count) return nothing;
		return html`<span class="total"
			>${
				count === 1
					? msg("1 pending invitation")
					: msg(str`${count} pending invitations`)
			}</span
		>`;
	}

	/** Always in the page, so that filling it is announced. */
	#renderNotice() {
		const texts = {
			found: () => msg("The invitation from your notification is highlighted."),
			gone: () =>
				msg("The invitation from your notification is no longer pending."),
			"": () => "",
		};
		return html`<p
			role="status"
			class=${this.target === "gone" ? "gone" : "wa-visually-hidden"}
		>${texts[this.target]()}</p>`;
	}

	override render() {
		return html`<style>
				planu-inbox-page {
					display: block;
					padding: var(--wa-space-l);
				}
				planu-inbox-page > section {
					inline-size: min(48rem, 100%);
					margin-inline: auto;
				}
				planu-inbox-page h2 {
					margin-block-end: var(--wa-space-m);
				}
				planu-inbox-page .total {
					display: block;
					font-family: var(--wa-font-family-body);
					font-size: var(--wa-font-size-m);
					font-weight: var(--wa-font-weight-normal);
				}
				planu-inbox-page h2:focus {
					outline: none;
				}
				planu-inbox-page .empty {
					text-align: center;
				}
				planu-inbox-page .empty p {
					margin-block: var(--wa-space-s);
				}
			</style>
			<section
				aria-labelledby="inbox-title"
				aria-busy=${this.count === undefined ? "true" : "false"}
			>
				<h2 id="inbox-title" tabindex="-1">
					${msg("Inbox")} ${this.#renderCount()}
				</h2>
				${this.#renderNotice()}
				${this.#pushAsk}
				${this.#list}
				${
					this.count === 0
						? html`<div class="empty">
								<p><strong>${msg("No pending invitations")}</strong></p>
								<p>${msg("When someone invites you to a plan, you can accept or decline it here.")}</p>
							</div>`
						: nothing
				}
				${this.#history}
			</section>
		`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-inbox-page": PlanuInboxPage;
	}
}
