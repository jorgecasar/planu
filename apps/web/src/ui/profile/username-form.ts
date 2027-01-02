import "@awesome.me/webawesome/dist/components/button/button.js";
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

	#busyHold = new BusyHoldController(this);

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
		void this.#load();
	}

	override render() {
		return html`
			<form class="wa-stack wa-gap-s" @submit=${this.#onSubmit}>
				<wa-input
					name="username"
					autocomplete="username"
					autocapitalize="off"
					spellcheck="false"
					label=${msg("Username")}
					.value=${this.draft ?? this.current}
					@input=${this.#onInput}
				></wa-input>
				${
					this.error
						? html`<wa-callout variant="danger" role="alert">${this.error}</wa-callout>`
						: nothing
				}
				<div aria-live="polite">
					${this.saved ? html`<p role="status">${msg("Username saved.")}</p>` : nothing}
				</div>
				<wa-button type="submit" ?disabled=${!this.username || this.saving}>
					${this.saving ? msg("Saving…") : msg("Save username")}
				</wa-button>
			</form>
		`;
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
	}

	#onSubmit(event: Event): void {
		event.preventDefault();
		const port = this.username;
		if (!port || this.saving) return;

		const value = this.draft ?? this.current;
		const validation = validateUsername(value);
		this.saved = false;
		this.error = validation.ok ? "" : rejectionMessage(validation.reason);
		if (validation.ok) void this.#claim(port, value);
	}

	async #claim(port: UsernamePort, value: string): Promise<void> {
		this.saving = true;
		try {
			const claim = await port.claimUsername(value);
			if (port !== this.username) return;
			if (claim.kind !== "ok") {
				this.error = refusalMessage(claim.kind);
				return;
			}
			this.current = claim.username;
			// Whatever was typed while saving stays.
			if (this.draft === value) this.draft = undefined;
			this.saved = true;
		} catch {
			// What was typed stays, and the button can be pressed again.
			if (port === this.username) this.error = unexpectedMessage();
		} finally {
			if (port === this.username) this.saving = false;
		}
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-username-form": PlanuUsernameForm;
	}
}
