// The host registers the `wa-*` elements used here. Importing it also keeps the
// bundler from splitting the shared chunks for this lazy module.
import "./share-dialog.js";

import { msg } from "@lit/localize";
import { html, nothing, type ReactiveControllerHost } from "lit";
import type { SharingPort } from "../../application/ports/sharing.js";

interface ShareLinkDeps {
	reportError: (error: unknown, context: string) => void;
	getSharing: () => SharingPort | undefined;
	/** `undefined` when there is no event, or the user cannot manage it. */
	getEventId: () => string | undefined;
}

/**
 * The event's share link inside the share dialog. The link is given out once,
 * when created: an already active one can only be replaced or revoked.
 */
export class ShareLinkSection {
	readonly #host: ReactiveControllerHost;
	readonly #deps: ShareLinkDeps;

	#eventId: string | undefined;
	/** `undefined` until the status is known. */
	#active: boolean | undefined;
	#value = "";
	#copied = false;
	#revoked = false;
	#busy = false;
	#error = "";

	constructor(host: ReactiveControllerHost, deps: ShareLinkDeps) {
		this.#host = host;
		this.#deps = deps;
	}

	/** A new snapshot of the same event keeps the link; reopening does not. */
	sync(reopened: boolean): void {
		const eventId = this.#deps.getEventId();
		if (!reopened && eventId === this.#eventId) return;
		this.#eventId = eventId;
		this.#value = "";
		this.#copied = false;
		this.#revoked = false;
		void this.#load();
	}

	async #load(): Promise<void> {
		this.#active = undefined;
		await this.#run(
			msg(
				"The link status could not be loaded. Close and reopen to try again.",
			),
			async (sharing, eventId) => {
				const { active } = await sharing.getShareLinkStatus(eventId);
				if (eventId === this.#eventId) this.#active = active;
			},
		);
	}

	readonly #create = (): Promise<void> =>
		this.#run(
			msg("The link could not be activated."),
			async (sharing, eventId) => {
				const { value } = await sharing.createShareLink(eventId);
				if (eventId !== this.#eventId) return;
				this.#value = value;
				this.#active = true;
				this.#revoked = false;
				await this.#copy();
			},
		);

	readonly #revoke = (): Promise<void> =>
		this.#run(
			msg("The link could not be revoked."),
			async (sharing, eventId) => {
				await sharing.revokeShareLink(eventId);
				if (eventId !== this.#eventId) return;
				this.#value = "";
				this.#copied = false;
				this.#active = false;
				this.#revoked = true;
			},
		);

	/** Runs one port call, showing `failure` if it rejects. */
	async #run(
		failure: string,
		action: (sharing: SharingPort, eventId: string) => Promise<void>,
	): Promise<void> {
		const sharing = this.#deps.getSharing();
		const eventId = this.#eventId;
		if (!sharing || !eventId) return;

		this.#error = "";
		this.#busy = true;
		this.#host.requestUpdate();
		try {
			// The buttons are disabled on screen before the call goes out.
			await this.#host.updateComplete;
			await action(sharing, eventId);
		} catch (error) {
			this.#deps.reportError(error, "share-link");
			if (eventId === this.#eventId) this.#error = failure;
		} finally {
			this.#busy = false;
			this.#host.requestUpdate();
		}
	}

	readonly #copy = async (): Promise<void> => {
		this.#copied = false;
		try {
			await navigator.clipboard.writeText(this.#value);
			this.#error = "";
			this.#copied = true;
		} catch {
			// The user sees the failure and can try again.
			this.#error = msg("The link could not be copied.");
		}
		this.#host.requestUpdate();
	};

	render(online: boolean) {
		const disabled = this.#busy || !online;
		return html`<section class="share-link wa-stack">
			<h3>${msg("Share by link")}</h3>
			${
				this.#error && this.#active !== undefined
					? html`<wa-callout variant="danger" role="alert">${this.#error}</wa-callout>`
					: nothing
			}
			${this.#renderControls(disabled)}
			${
				this.#active || this.#revoked
					? html`<p>${msg("Revoking the link won't remove people who already joined.")}</p>`
					: nothing
			}
		</section>`;
	}

	#renderControls(disabled: boolean) {
		if (this.#active === undefined) return this.#renderUnknown();
		if (!this.#active) {
			return html`<div class="wa-cluster">
				${this.#button("activate-link", msg("Activate link"), this.#create, disabled)}
			</div>`;
		}
		return html`
			${
				this.#value
					? html`<p class="link-value">${this.#value}</p>`
					: html`<p>${msg("The link is active. It is only shown when created: regenerate it to get a new one.")}</p>`
			}
			<div class="wa-cluster">
				${this.#value ? this.#button("copy-link", msg("Copy link"), this.#copy, this.#busy) : nothing}
				${this.#button("regenerate-link", msg("Regenerate link"), this.#create, disabled)}
				${this.#button("revoke-link", msg("Revoke link"), this.#revoke, disabled)}
				<span role="status">${this.#copied ? msg("Link copied.") : nothing}</span>
			</div>
		`;
	}

	#renderUnknown() {
		if (this.#busy) return html`<p>${msg("Loading…")}</p>`;
		return this.#error ? html`<p role="alert">${this.#error}</p>` : nothing;
	}

	#button(
		action: string,
		label: string,
		onClick: () => Promise<void>,
		disabled: boolean,
	) {
		return html`<wa-button
			data-action=${action}
			size="s"
			appearance="outlined"
			?disabled=${disabled}
			@click=${onClick}
		>
			${label}
		</wa-button>`;
	}
}
