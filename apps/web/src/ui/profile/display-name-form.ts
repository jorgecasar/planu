import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import { msg } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ZodError } from "zod";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import { updateDisplayName } from "../../application/update-display-name.js";
import { authErrorMessage } from "../../domain/auth-errors.js";
import { BusyHoldController } from "../busy-hold-controller.js";
import { FieldCommit } from "./field-commit.js";

/**
 * Edits the display name from the profile, saving when the field is left or on
 * Enter. Light DOM, like `planu-change-email-form`: markup and styles stay in
 * the profile's shadow root. On success it fires `display-name-updated` with
 * the refreshed user, because `updateProfile` does not make
 * `onAuthStateChanged` fire.
 */
@customElement("planu-display-name-form")
export class PlanuDisplayNameForm extends LitElement {
	@property({ attribute: false }) user: SessionUser | undefined;
	@property({ attribute: false }) session: SessionPort | undefined;
	@property({ attribute: false }) sharing: SharingPort | undefined;
	@state() private draft: string | undefined;
	@state() private saving = false;
	@state() private status = "";
	@state() private error = "";

	/** Committed while a save was in flight: saved right after it. */
	#queued: string | undefined;
	#busyHold = new BusyHoldController(this);
	readonly #field = new FieldCommit(() => this.#commit(this.draft));

	protected override updated(): void {
		const edited =
			this.draft !== undefined && this.draft !== (this.user?.displayName ?? "");
		this.#busyHold.set(this.saving || edited);
	}

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	override render() {
		// Hidden while empty, not removed: a live region has to stay to be heard.
		const status = this.saving ? msg("Saving…") : this.status;
		return html`
			<form class="wa-stack wa-gap-2xs" @submit=${this.#onCommit}>
				<wa-input
					name="displayName"
					autocomplete="name"
					label=${msg("Display name")}
					.value=${this.draft ?? this.user?.displayName ?? ""}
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
				<p role="status" class=${status ? "" : "wa-visually-hidden"}>${status}</p>
			</form>
		`;
	}

	#onInput(event: Event): void {
		this.#field.failed = false;
		this.draft = (event.target as HTMLInputElement).value;
		this.status = "";
		this.error = "";
	}

	/** The field changed, or the form was submitted. */
	#onCommit(event: Event): void {
		event.preventDefault();
		this.#commit(this.draft);
	}

	#commit(value: string | undefined): void {
		const { session, sharing } = this;
		if (!session || !sharing || value === undefined) return;
		if (this.saving) {
			this.#queued = value;
			return;
		}
		if (value.trim() === (this.user?.displayName ?? "")) {
			if (this.draft === value) this.draft = undefined;
			return;
		}
		void this.#save(session, sharing, value);
	}

	async #save(
		session: SessionPort,
		sharing: SharingPort,
		value: string,
	): Promise<void> {
		this.#field.failed = false;
		this.saving = true;
		this.status = "";
		this.error = "";
		try {
			this.#onSaved(await updateDisplayName(session, sharing, value), value);
		} catch (cause) {
			this.#field.failed = !(cause instanceof ZodError);
			this.error =
				cause instanceof ZodError
					? (cause.issues[0]?.message ?? "")
					: authErrorMessage(cause);
		} finally {
			this.saving = false;
			const queued = this.#queued;
			this.#queued = undefined;
			if (queued !== value) this.#commit(queued);
		}
	}

	#onSaved(updated: SessionUser, value: string): void {
		this.user = updated;
		// Whatever was typed while saving stays.
		if (this.draft === value) this.draft = undefined;
		this.status = msg("Saved.");
		this.dispatchEvent(
			new CustomEvent("display-name-updated", {
				detail: updated,
				bubbles: true,
				composed: true,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-display-name-form": PlanuDisplayNameForm;
	}
}
