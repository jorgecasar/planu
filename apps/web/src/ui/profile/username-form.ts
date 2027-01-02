import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import { consume } from "@lit/context";
import { msg } from "@lit/localize";
import { html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	type UsernamePort,
	usernameContext,
} from "../../application/ports/username.js";
import { validateUsername } from "../../domain/username.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { FieldCommit } from "./field-commit.js";
import {
	refusalMessage,
	rejectionMessage,
	unexpectedMessage,
} from "./username-messages.js";

/**
 * Chooses or changes the unique username from the profile. Light DOM, like
 * `planu-display-name-form`.
 */
@customElement("planu-username-form")
export class PlanuUsernameForm extends LitElement {
	@consume({ context: usernameContext, subscribe: true })
	@property({ attribute: false })
	username: UsernamePort | undefined;
	@state() private current = "";
	@state() private draft: string | undefined;
	@state() private saving = false;
	@state() private saved = false;
	@state() private error = "";

	/** Committed while a claim was in flight: claimed right after it. */
	#queued: string | undefined;
	/** The server said no: asking again without a new input is pointless. */
	#refused: string | undefined;
	#busyHold = new BusyHoldController(this);
	readonly #field = new FieldCommit(() => this.#commit(this.draft));

	protected override updated(): void {
		const edited = this.draft !== undefined && this.draft !== this.current;
		this.#busyHold.set(this.saving || edited);
	}

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	/** A new port is another session: nothing typed or shown carries over. */
	protected override willUpdate(changed: PropertyValues<this>): void {
		if (!changed.has("username")) return;
		this.current = "";
		this.draft = undefined;
		this.saving = false;
		this.saved = false;
		this.error = "";
		this.#queued = undefined;
		this.#refused = undefined;
		this.#field.failed = false;
		void this.#load();
	}

	override render() {
		return html`
			<form class="wa-stack wa-gap-2xs" @submit=${this.#onCommit}>
				<wa-input
					name="username"
					autocomplete="username"
					autocapitalize="off"
					spellcheck="false"
					label=${msg("Username")}
					.value=${this.draft ?? this.current}
					@input=${this.#onInput}
					@change=${this.#onCommit}
					@keydown=${this.#field.onKeydown}
					@focus=${this.#field.onFocus}
					@blur=${this.#field.onBlur}
				></wa-input>
				${
					this.error
						? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
						: nothing
				}
				${this.#renderStatus()}
			</form>
		`;
	}

	/** Hidden while empty, not removed: a live region has to stay to be heard. */
	#renderStatus() {
		const done = this.saved ? msg("Username saved.") : "";
		const text = this.saving ? msg("Saving…") : done;
		return html`<div aria-live="polite" class=${text ? "" : "wa-visually-hidden"}>
			${text ? html`<p role="status">${text}</p>` : nothing}
		</div>`;
	}

	async #load(): Promise<void> {
		const port = this.username;
		if (!port) return;
		try {
			const current = await port.readUsername();
			if (port === this.username) this.current = current;
		} catch {
			// The field stays empty and usable: a name can still be claimed.
			if (port === this.username) this.error = unexpectedMessage();
		}
	}

	#onInput(event: Event): void {
		this.draft = (event.target as HTMLInputElement).value;
		this.saved = false;
		this.error = "";
		this.#refused = undefined;
		this.#field.failed = false;
	}

	/** The field changed, or the form was submitted. */
	#onCommit(event: Event): void {
		event.preventDefault();
		this.#commit(this.draft);
	}

	/** An unchanged or invalid name never spends one of the daily changes. */
	#commit(value: string | undefined): void {
		const port = this.username;
		if (!port || value === undefined || value === this.#refused) return;
		if (this.saving) {
			this.#queued = value;
			return;
		}
		if (value.toLowerCase() === this.current) {
			if (this.draft === value) this.draft = undefined;
			return;
		}
		const validation = validateUsername(value);
		this.saved = false;
		this.error = validation.ok ? "" : rejectionMessage(validation.reason);
		if (validation.ok) void this.#claim(port, value);
	}

	async #claim(port: UsernamePort, value: string): Promise<void> {
		this.#field.failed = false;
		this.saving = true;
		try {
			const claim = await port.claimUsername(value);
			if (port !== this.username) return;
			if (claim.kind !== "ok") {
				this.#refused = value;
				this.error = refusalMessage(claim.kind);
				return;
			}
			this.current = claim.username;
			// Whatever was typed while saving stays.
			if (this.draft === value) this.draft = undefined;
			this.saved = true;
		} catch {
			// What was typed stays, and Enter or leaving again retries.
			if (port !== this.username) return;
			this.#field.failed = true;
			this.error = unexpectedMessage();
		} finally {
			if (port === this.username) {
				this.saving = false;
				const queued = this.#queued;
				this.#queued = undefined;
				if (queued !== value) this.#commit(queued);
			}
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-username-form": PlanuUsernameForm;
	}
}
