import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { eventRepositoryContext, userContext } from "../application/context.js";
import {
	createPendingEventDeletion,
	type PendingDeletion,
	type PendingEventDeletion,
} from "../application/delete-event.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import type { SessionUser } from "../application/ports/session.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

/**
 * «Plan deleted · Undo», while a deletion waits, and its failure after. The
 * shell holds it above the pages, so the undo outlives the one that asked, and
 * gets `planu-hidden-plans` with what they must hide every time it changes.
 */
@customElement("planu-undo-delete")
export class PlanuUndoDelete extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			position: fixed;
			inset-block-end: calc(var(--wa-space-l) + var(--planu-bar-size, 0px));
			inset-inline: var(--wa-space-l);
			margin-inline: auto;
			width: fit-content;
			z-index: 11;
		}
		div:not(:empty) {
			padding: var(--wa-space-s) var(--wa-space-l);
			background: var(--wa-color-surface-raised);
			border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
			border-radius: var(--wa-border-radius-m);
			box-shadow: var(--wa-shadow-m);
		}
		button {
			min-block-size: 44px;
			text-decoration: underline;
		}
	`,
	];

	@consume({ context: eventRepositoryContext, subscribe: true })
	private repository: EventRepositoryPort | undefined;

	@consume({ context: userContext, subscribe: true })
	@state()
	private user: SessionUser | null | undefined;

	#deletion: PendingEventDeletion | undefined;

	#uid: string | undefined;

	/** Holds a plan's deletion so it can be undone (#1181). */
	schedule({ id, ownerUid }: PendingDeletion): void {
		if (!this.repository) return;
		// Before its first update too, or that one would take it for a change.
		this.willUpdate();
		if (!this.#deletion) {
			const deletion = createPendingEventDeletion(this.repository);
			deletion.subscribe(() => {
				const detail = { isHidden: deletion.isHidden };
				this.dispatchEvent(new CustomEvent("planu-hidden-plans", { detail }));
				this.requestUpdate();
			});
			this.#deletion = deletion;
		}
		this.#deletion.schedule(id, ownerUid);
	}

	/** A removed element leaves no timer behind: the plan is kept. */
	override disconnectedCallback(): void {
		this.#deletion?.dispose();
		this.#deletion = undefined;
		super.disconnectedCallback();
	}

	/** Another session cannot delete it: the plan stays. */
	protected override willUpdate(): void {
		if (this.user?.uid === this.#uid) return;
		this.#uid = this.user?.uid;
		this.#deletion?.dispose();
		this.#deletion = undefined;
	}

	/**
	 * Both regions stay in the page: one added with its text is often mute. The
	 * failure's takes no `alert` role, or every page would have an empty alert.
	 */
	override render() {
		const deletion = this.#deletion;
		return html`<div role="status" class="wa-cluster">${
			deletion?.pending
				? html`<span>${msg("Plan deleted")}</span><button type="button" class="wa-plain" @click=${() => deletion.undo()}>${msg("Undo")}</button>`
				: nothing
		}</div><div aria-live="assertive" class="wa-cluster">${
			deletion?.failed
				? html`<span>${msg("The plan could not be deleted. Please try again.")}</span><button type="button" class="wa-plain" @click=${() => deletion.clearError()}>${msg("Close")}</button>`
				: nothing
		}</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-undo-delete": PlanuUndoDelete;
	}
}
