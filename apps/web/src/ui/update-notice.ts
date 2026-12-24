import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/**
 * Tells the person a new version of planu is ready (ADR 0030). Nothing reloads
 * by itself: the page changes only after they press the button, so they never
 * lose an edit half made. Created only when the service worker
 * reports a waiting version.
 *
 * `app-shell` imports it, so it ships in that chunk: a chunk of its own made
 * Rollup regroup the shared Web Awesome code past its size budget. It uses
 * native buttons for the same reason, and it stays hidden until a version waits.
 */
@customElement("planu-update-notice")
export class PlanuUpdateNotice extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
			/* Fixed, above the toast: appended after the app, a plain block sat
			   below a page that fills the screen and nobody ever saw it. */
			position: fixed;
			inset-inline: 0;
			inset-block-end: var(--planu-bottom-bar, 0px);
			z-index: 20;
		}
		div[role="status"] {
			padding: var(--wa-space-m) var(--wa-space-l);
			background: var(--wa-color-surface-raised);
			border-block-start: var(--wa-border-width-s) solid
				var(--wa-color-surface-border);
		}
		.actions {
			display: flex;
			flex-wrap: wrap;
			gap: var(--wa-space-s);
			margin-block-start: var(--wa-space-s);
		}
		button {
			font: inherit;
			padding: var(--wa-space-xs) var(--wa-space-m);
			border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
			border-radius: var(--wa-border-radius-m);
			background: var(--wa-color-surface-default);
			color: inherit;
			cursor: pointer;
		}
		button:disabled {
			cursor: default;
			opacity: 0.6;
		}
	`,
	];

	/** Makes the waiting version take over; the page reloads afterwards. */
	@property({ attribute: false })
	apply: () => void = () => {};

	@state() private dismissed = false;
	@state() private applying = false;

	override render() {
		if (this.dismissed) return nothing;
		return html`
			<div role="status">
				${msg("A new version of planu is ready.")}
				<div class="actions">
					<button
						type="button"
						?disabled=${this.applying}
						@click=${() => {
							this.applying = true;
							this.apply();
						}}
					>
						${msg("Update now")}
					</button>
					<button
						type="button"
						?disabled=${this.applying}
						@click=${() => {
							this.dismissed = true;
						}}
					>
						${msg("Later")}
					</button>
				</div>
			</div>
		`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-update-notice": PlanuUpdateNotice;
	}
}
