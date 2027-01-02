import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { installContext, userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { InstallPort } from "../../domain/install-state.js";

/**
 * Invites to install planu, or, in the installed app, to reinstall it when its
 * manifest changed (issue #781). Closable, and closing is remembered (the
 * rules live in `domain/install-state.ts` and run in the port, which also
 * holds it back while an editor or an analysis is busy); only with a session.
 * `app-shell` loads it after its first paint (`shell-deferred.ts`); the port
 * comes, also lazily and only once there is a session, from the composition
 * root (`installContext`).
 */
@customElement("planu-install-toast")
export class PlanuInstallToast extends LitElement {
	/** Light DOM: it renders into `app-shell`'s shadow root, which already
	 * carries the shared Web Awesome sheets. Importing `webAwesomeStyles` in
	 * its own lazy chunk made Rollup regroup the shared code (see
	 * `update-notice.ts`), so its few rules ride in the template, scoped by
	 * its tag so they never reach the rest of the shell. */
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: installContext })
	private loadInstall: (() => Promise<InstallPort>) | undefined;

	/** Set by the loader; a property so tests can hand one in. */
	@property({ attribute: false }) install: InstallPort | undefined;

	/** Closed or used in this visit. */
	@state() private closed = false;

	#unsubscribe: (() => void) | undefined;

	/** The port was asked for (or handed in): it is asked for once. */
	#requested = false;

	override connectedCallback(): void {
		super.connectedCallback();
		if (this.install) {
			this.#requested = true;
			this.#attach(this.install);
		}
	}

	/** The port, its own lazy chunk, only with a session: `app-shell` defines
	 * this element before there is one (#795). */
	override willUpdate(): void {
		if (this.#requested || !this.user) return;
		this.#requested = true;
		this.loadInstall?.().then(
			(install) => {
				this.install = install;
				if (this.isConnected) this.#attach(install);
			},
			// A chunk lost to a deploy: no invitation this visit, nothing else.
			() => {},
		);
	}

	#attach(install: InstallPort) {
		this.#unsubscribe = install.subscribe(() => this.requestUpdate());
	}

	override disconnectedCallback(): void {
		this.#unsubscribe?.();
		super.disconnectedCallback();
	}

	#offer() {
		if (!this.install || !this.user || this.closed) return undefined;
		return this.install.offer();
	}

	#reinstallSteps() {
		const platform = this.install?.platform();
		if (platform === "android")
			return msg(
				"On Android: hold the planu icon, remove it, then open planu in Chrome and install it again.",
			);
		if (platform === "ios")
			return msg(
				"On iPhone or iPad: remove planu from the Home Screen, open it in Safari and tap Share, then Add to Home Screen.",
			);
		return msg(
			"Uninstall planu from the menu of its window, then open it in the browser and install it again.",
		);
	}

	#button(label: string, action: () => unknown) {
		return html`<button type="button" @click=${() => {
			this.closed = true;
			void action();
		}}>${label}</button>`;
	}

	#content() {
		const offer = this.#offer();
		const install = this.install;
		if (!offer || !install) return "";
		const close = this.#button(msg("Close"), () => install.dismiss(offer));
		if (offer === "reinstall")
			return html`<span>${msg("Reinstall planu to get the latest features.")} ${this.#reinstallSteps()}</span>
				${this.#button(msg("Done"), () => install.reinstalled())}${close}`;
		if (offer === "ios-steps")
			return html`<span>${msg("Install planu on your iPhone or iPad: tap Share, then Add to Home Screen.")}</span>${close}`;
		return html`<span>${msg("Install planu to open it like any other app.")}</span>
			${this.#button(msg("Install"), () => install.prompt())}${close}`;
	}

	/** Always in the page, like the connectivity toast: only its content changes. */
	override render() {
		return html`<style>
				planu-install-toast {
					position: fixed;
					inset-block-end: calc(var(--wa-space-l) + var(--planu-bottom-bar, 0px));
					inset-inline: var(--wa-space-l);
					display: flex;
					justify-content: center;
					pointer-events: none;
					z-index: 9;
				}
				planu-install-toast > [role="status"]:not(:empty) {
					pointer-events: auto;
					display: flex;
					flex-wrap: wrap;
					align-items: center;
					gap: var(--wa-space-s) var(--wa-space-m);
					max-inline-size: 40rem;
					padding: var(--wa-space-s) var(--wa-space-l);
					background: var(--wa-color-surface-raised);
					border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
					border-radius: var(--wa-border-radius-m);
					box-shadow: var(--wa-shadow-m);
				}
				planu-install-toast button {
					font: inherit;
					cursor: pointer;
					background: none;
					border: none;
					color: inherit;
					text-decoration: underline;
				}
			</style>
			<div role="status">${this.#content()}</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-install-toast": PlanuInstallToast;
	}
}
