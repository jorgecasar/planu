import { consume } from "@lit/context";
import { msg, str } from "@lit/localize";
import { css, html, LitElement, nothing, render } from "lit";
import { state } from "lit/decorators.js";
import { userContext } from "../application/context.js";
import {
	formatRejectedWriteText,
	type RejectedWrite,
	type RejectedWritesPort,
	rejectedWritesContext,
} from "../application/ports/rejected-writes.js";
import type { SessionUser } from "../application/ports/session.js";
import { webAwesomeStyles } from "./styles/web-awesome.js";

type Outcome = "retry-failed" | "copied" | "copy-failed";

/**
 * Tells the signed-in person that a save the server refused later did not
 * happen, and keeps what they wrote to retry, copy or discard (HU-1550).
 * Loaded with the session (`shell-deferred.ts`), so native elements with Web
 * Awesome's styles: importing `wa-*` here split them out of the shell.
 */
export class PlanuRejectedWrites extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
			}
			.frame {
				margin: var(--wa-space-s) var(--wa-space-l);
				padding: var(--wa-space-s) var(--wa-space-m);
				background: var(--wa-color-danger-fill-quiet);
				color: var(--wa-color-danger-on-quiet);
				border: var(--wa-border-width-s) solid
					var(--wa-color-danger-border-quiet);
				border-radius: var(--wa-border-radius-m);
			}
		`,
	];

	@consume({ context: userContext, subscribe: true })
	@state()
	private user: SessionUser | null | undefined;

	@consume({ context: rejectedWritesContext, subscribe: true })
	@state()
	private writes: RejectedWritesPort | undefined;

	@state() private busy = new Set<string>();

	@state() private outcomes = new Map<string, Outcome>();

	#unsubscribe: (() => void) | undefined;

	#subscribed: RejectedWritesPort | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		this.#listen(this.writes);
	}

	override disconnectedCallback(): void {
		this.#listen(undefined);
		super.disconnectedCallback();
	}

	override willUpdate(): void {
		// A retry or copy settling after removal must not subscribe again.
		if (this.isConnected && this.writes !== this.#subscribed) {
			this.#listen(this.writes);
		}
	}

	#listen(port: RejectedWritesPort | undefined): void {
		this.#unsubscribe?.();
		this.#subscribed = port;
		this.#unsubscribe = port?.subscribe(() => this.requestUpdate());
	}

	#visible(): readonly RejectedWrite[] {
		const uid = this.user?.uid;
		if (!uid) return [];
		return (this.writes?.items ?? []).filter((item) => item.ownerUid === uid);
	}

	#setOutcome(id: string, outcome: Outcome | undefined): void {
		const next = new Map(this.outcomes);
		if (outcome) next.set(id, outcome);
		else next.delete(id);
		this.outcomes = next;
	}

	#setBusy(id: string, busy: boolean): void {
		const next = new Set(this.busy);
		if (busy) next.add(id);
		else next.delete(id);
		this.busy = next;
	}

	async #retry(id: string): Promise<void> {
		this.#setBusy(id, true);
		this.#setOutcome(id, undefined);
		let saved = false;
		try {
			saved = (await this.writes?.retry(id)) ?? false;
		} catch {
			// `saved` stays false: the notice says so and the entry is kept.
		} finally {
			this.#setBusy(id, false);
		}
		this.#setOutcome(id, saved ? undefined : "retry-failed");
	}

	async #copy(entry: RejectedWrite): Promise<void> {
		try {
			await navigator.clipboard.writeText(formatRejectedWriteText(entry));
			this.#setOutcome(entry.id, "copied");
		} catch {
			// Clipboard refused: say so, the entry stays to try again.
			this.#setOutcome(entry.id, "copy-failed");
		}
	}

	#discard(id: string): void {
		this.#setOutcome(id, undefined);
		this.writes?.discard(id);
	}

	#outcomeText(outcome: Outcome | undefined) {
		switch (outcome) {
			case "retry-failed":
				return msg("It still could not be saved.");
			case "copied":
				return msg("Copied to the clipboard.");
			case "copy-failed":
				return msg("It could not be copied.");
			default:
				return nothing;
		}
	}

	/** The visible frame, in the shadow root; the alert itself is slotted in. */
	#renderFrame(entry: RejectedWrite) {
		return html`<div class="frame">
			<p aria-hidden="true">${notSavedText(entry)}</p>
			<slot name=${`entry-${entry.id}`}></slot>
		</div>`;
	}

	/**
	 * The alert, in light DOM next to its actions, so what it announces and
	 * the buttons it offers live together and are announced once.
	 */
	#renderAlert(entry: RejectedWrite) {
		return html`<div slot=${`entry-${entry.id}`} role="alert">
			<span class="wa-visually-hidden">${notSavedText(entry)}</span>
			<p>${this.#outcomeText(this.outcomes.get(entry.id))}</p>
			<div class="wa-cluster wa-gap-xs">
				<button
					type="button"
					class="wa-brand"
					data-action="retry"
					?disabled=${this.busy.has(entry.id)}
					@click=${() => this.#retry(entry.id)}
				>
					${msg("Retry")}
				</button>
				<button
					type="button"
					class="wa-outlined"
					data-action="copy"
					@click=${() => this.#copy(entry)}
				>
					${msg("Copy")}
				</button>
				<button
					type="button"
					class="wa-plain"
					data-action="discard"
					@click=${() => this.#discard(entry.id)}
				>
					${msg("Discard")}
				</button>
			</div>
		</div>`;
	}

	override render() {
		return this.#visible().map((entry) => this.#renderFrame(entry));
	}

	override updated(): void {
		const alerts = this.#visible().map((entry) => this.#renderAlert(entry));
		render(alerts, this, { host: this });
	}
}

function notSavedText(entry: RejectedWrite): string {
	const title = entry.values.title || msg("Untitled plan");
	return msg(
		str`"${title}" was not saved: the server rejected it. What you wrote is kept here.`,
	);
}

// Defined only once, so loading the module a second time does not throw.
if (!customElements.get("planu-rejected-writes")) {
	customElements.define("planu-rejected-writes", PlanuRejectedWrites);
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-rejected-writes": PlanuRejectedWrites;
	}
}
