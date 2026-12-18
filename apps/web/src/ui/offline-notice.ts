import { msg } from "@lit/localize";
import { css, html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { appConnectivity, type Connectivity } from "../domain/connectivity.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/**
 * Says so when the browser is offline (ADR 0030). The `role="status"` region
 * is always in the page and only its text changes: a live region added
 * together with its text is often not announced, one that already exists is.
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
		return html`<div role="status">${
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
