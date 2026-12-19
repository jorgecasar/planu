import { msg } from "@lit/localize";
import { css, html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { appConnectivity, type Connectivity } from "../domain/connectivity.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/**
 * Shows, while the browser is offline, that it is (ADR 0030). It is the
 * persistent state, and deliberately not a live region: announcing the change
 * is the job of `planu-connectivity-toast` (ADR 0031).
 */
@customElement("planu-offline-notice")
export class PlanuOfflineNotice extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
		}
		[role="status"]:not(:empty) {
			padding: var(--wa-space-s) var(--wa-space-l);
			background: var(--wa-color-surface-raised);
			border-block-end: var(--wa-border-width-s) solid
				var(--wa-color-surface-border);
		}
	`,
	];

	/** Injected so tests can use their own; the app-wide one by default. */
	@property({ attribute: false })
	connectivity: Connectivity = appConnectivity();

	@state() private online = true;

	#unsubscribe: (() => void) | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		this.online = this.connectivity.online();
		this.#unsubscribe = this.connectivity.subscribe((online) => {
			this.online = online;
		});
	}

	override disconnectedCallback(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
		super.disconnectedCallback();
	}

	override render() {
		// Not a live region: the toast announces the change (ADR 0031), and two
		// regions would read it twice. This one is the state, always visible.
		return html`<div data-offline-state>${
			this.online
				? ""
				: msg(
						"You are offline. You can still see and edit your events; the changes are sent when the connection returns.",
					)
		}</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-offline-notice": PlanuOfflineNotice;
	}
}
