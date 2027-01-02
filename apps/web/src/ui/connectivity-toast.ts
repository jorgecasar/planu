import { msg } from "@lit/localize";
import { css, html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { appConnectivity, type Connectivity } from "../domain/connectivity.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/**
 * Tells the person, once, that the app lost the connection or got it back
 * (ADR 0031). The fixed notice (`planu-offline-notice`) shows the state; this
 * one announces the change, and it is the only live region of the two so a
 * screen reader does not read it twice.
 *
 * Only transitions count: opening the app without a network is not a change,
 * and the fixed notice already says it. A flicker is dropped by waiting a
 * moment before saying "offline" and cancelling if the network returns.
 */
@customElement("planu-connectivity-toast")
export class PlanuConnectivityToast extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			position: fixed;
			inset-block-end: calc(var(--wa-space-l) + var(--planu-bottom-bar, 0px));
			inset-inline: var(--wa-space-l);
			display: flex;
			justify-content: center;
			pointer-events: none;
			z-index: 10;
		}
		[role="status"]:not(:empty) {
			pointer-events: auto;
			display: flex;
			align-items: center;
			gap: var(--wa-space-m);
			padding: var(--wa-space-s) var(--wa-space-l);
			background: var(--wa-color-surface-raised);
			border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
			border-radius: var(--wa-border-radius-m);
			box-shadow: var(--wa-shadow-m);
		}
		button {
			font: inherit;
			cursor: pointer;
			background: none;
			border: none;
			color: inherit;
			text-decoration: underline;
		}
	`,
	];

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	/** How long "offline" waits, to drop a flicker of the network. */
	@property({ type: Number }) offlineDelayMs = 400;

	/** How long a toast stays when nobody closes it. */
	@property({ type: Number }) visibleMs = 6000;

	@state() private message = "";

	#unsubscribe: (() => void) | undefined;

	#delay: ReturnType<typeof setTimeout> | undefined;

	#hide: ReturnType<typeof setTimeout> | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		this.#unsubscribe = this.connectivity.subscribe((online) => {
			this.#clearDelay();
			if (online) {
				// Only worth saying if "offline" was said; a flicker never was.
				if (this.#saidOffline) this.#show(this.#backOnline());
				this.#saidOffline = false;
				return;
			}
			this.#delay = setTimeout(() => {
				this.#saidOffline = true;
				this.#show(this.#offline());
			}, this.offlineDelayMs);
		});
	}

	#saidOffline = false;

	#offline = () =>
		msg("You are working offline. Your changes are saved on this device.");

	#backOnline = () => msg("Back online. Sending your changes.");

	override disconnectedCallback(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		this.#clearDelay();
		clearTimeout(this.#hide);
		super.disconnectedCallback();
	}

	#clearDelay() {
		clearTimeout(this.#delay);
		this.#delay = undefined;
	}

	#show(text: string) {
		this.message = text;
		clearTimeout(this.#hide);
		this.#hide = setTimeout(() => this.#close(), this.visibleMs);
	}

	#close() {
		clearTimeout(this.#hide);
		this.message = "";
	}

	/** The region is always in the page and only its content changes: one added
	 * together with its text is often not announced, one that exists is. */
	override render() {
		return html`<div role="status">${
			this.message === ""
				? ""
				: html`<span>${this.message}</span><button type="button" @click=${() => this.#close()}>${msg("Close")}</button>`
		}</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-connectivity-toast": PlanuConnectivityToast;
	}
}
