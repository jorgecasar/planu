import { msg } from "@lit/localize";
import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { PendingEventDeletion } from "../application/delete-event.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/** «Plan deleted · Undo», while a deletion waits, and its failure after. */
@customElement("planu-undo-delete")
export class PlanuUndoDelete extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			position: fixed;
			inset-block-end: calc(var(--wa-space-l) + var(--planu-bar-size, 0px));
			inset-inline: var(--wa-space-l);
			display: flex;
			flex-direction: column;
			align-items: center;
			pointer-events: none;
			z-index: 11;
		}
		[role]:not(:empty) {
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
			min-block-size: 44px;
			font: inherit;
			cursor: pointer;
			background: none;
			border: none;
			color: inherit;
			text-decoration: underline;
		}
	`,
	];

	@property({ attribute: false }) deletion: PendingEventDeletion | undefined;

	#unsubscribe: (() => void) | undefined;

	protected override willUpdate(changed: PropertyValues): void {
		if (!changed.has("deletion")) return;
		this.#unsubscribe?.();
		this.#unsubscribe = this.deletion?.subscribe(() => this.requestUpdate());
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#unsubscribe?.();
	}

	/** Both regions stay in the page: one added with its text is often mute. */
	override render() {
		const { deletion } = this;
		return html`<div role="status">${
			deletion?.pending
				? html`<span>${msg("Plan deleted")}</span><button type="button" @click=${() => deletion.undo()}>${msg("Undo")}</button>`
				: nothing
		}</div><div role="alert">${
			deletion?.failed
				? html`<span>${msg("The plan could not be deleted. Please try again.")}</span><button type="button" @click=${() => deletion.clearError()}>${msg("Close")}</button>`
				: nothing
		}</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-undo-delete": PlanuUndoDelete;
	}
}
