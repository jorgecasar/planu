import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
// Unused here: keeps Web Awesome's popup code in the `dropdown` chunk instead
// of splitting it into an unbudgeted one.
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "@awesome.me/webawesome/dist/components/switch/switch.js";
import { consume } from "@lit/context";
import { localized, msg } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { userContext } from "../../application/context.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	LEAD_TIMES_MIN,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
import { getLocale } from "../../i18n/localization.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

type LeadName = "expiringLeadMin" | "startingLeadMin";

/** "3 hours", "1 day": `Intl` knows the plurals of each language. */
const leadLabel = (min: number): string =>
	new Intl.NumberFormat(getLocale(), {
		style: "unit",
		unit: min < 1440 ? "hour" : "day",
		unitDisplay: "long",
	}).format(min < 1440 ? min / 60 : min / 1440);

/** Which notifications an account wants, and how early (ADR 0034). */
@localized()
@customElement("planu-notification-settings-view")
export class PlanuNotificationSettingsView extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
		:host {
			display: block;
			inline-size: min(36rem, 100%);
			margin-inline: auto;
			padding: var(--wa-space-l);
		}
	`,
	];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: notificationSettingsContext, subscribe: true })
	private port: NotificationSettingsPort | undefined;

	/** Last values known to be stored; `undefined` until they load. */
	@state() private stored: NotificationSettings | undefined;
	/** Shown instead of `stored` while it is being saved. */
	@state() private draft: NotificationSettings | undefined;
	/** Of the latest load or save; `undefined` while it runs. */
	@state() private outcome: "saved" | "failed" | undefined;

	#uid: string | undefined;
	/** Numbers loads and saves, to tell a late answer from the latest one. */
	#turn = 0;
	#storedTurn = 0;

	override willUpdate(): void {
		const uid = this.user?.uid;
		if (!this.port || uid === this.#uid) return;
		this.#uid = uid;
		void this.#load();
	}

	async #load(): Promise<void> {
		const { port } = this;
		const uid = this.#uid;
		const turn = ++this.#turn;
		this.#storedTurn = turn;
		this.stored = undefined;
		this.draft = undefined;
		this.outcome = undefined;
		if (!port || !uid) return;
		try {
			const settings = await port.load(uid);
			if (turn === this.#turn) this.stored = settings;
		} catch {
			if (turn === this.#turn) this.outcome = "failed";
		}
	}

	#retry(): void {
		// The button goes away and would take the focus with it.
		this.renderRoot.querySelector("h2")?.focus();
		void this.#load();
	}

	async #save<K extends keyof NotificationSettings>(
		name: K,
		value: NotificationSettings[K],
	): Promise<void> {
		const { port } = this;
		const uid = this.#uid;
		const current = this.draft ?? this.stored;
		// Picking the same option again fires `change` too.
		if (!port || !uid || !current || current[name] === value) return;
		const turn = ++this.#turn;
		const next = { ...current, [name]: value };
		this.draft = next;
		this.outcome = undefined;
		const [{ status }] = await Promise.allSettled([port.save(uid, next)]);
		// Offline, a later save can settle first: never step back from it.
		if (status === "fulfilled" && turn > this.#storedTurn) {
			this.#storedTurn = turn;
			this.stored = next;
		}
		if (turn !== this.#turn) return;
		this.draft = undefined;
		this.outcome = status === "fulfilled" ? "saved" : "failed";
	}

	override render() {
		const settings = this.draft ?? this.stored;
		return html`<section class="wa-stack" aria-labelledby="title">
			<h2 id="title" tabindex="-1">${msg("Notifications")}</h2>
			${settings ? this.#renderTypes(settings) : nothing}
			${settings || this.outcome ? nothing : html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`}
			${this.outcome === "failed" ? this.#renderFailure(!settings) : nothing}
			<p role="status">${this.outcome === "saved" ? msg("Saved.") : nothing}</p>
		</section>`;
	}

	#renderFailure(loading: boolean) {
		return html`<wa-callout variant="danger" role="alert">
			${loading ? msg("Your settings could not be loaded.") : msg("The change could not be saved. Please try again.")}
			${loading ? html`<wa-button size="s" appearance="outlined" @click=${this.#retry}>${msg("Retry")}</wa-button>` : nothing}
		</wa-callout>`;
	}

	/** `live()`: after a failed save the control is not as Lit last painted it. */
	#renderTypes(settings: NotificationSettings) {
		const types = [
			["invitations", msg("Invitations"), msg("When someone invites you.")],
			["expiring", msg("Ending soon"), msg("Before a plan ends.")],
			["starting", msg("Starting soon"), msg("Before a plan starts.")],
		] as const;
		return types.map(
			([name, legend, hint]) => html`<fieldset class="wa-stack">
				<legend>${legend}</legend>
				<wa-switch
					name=${name}
					hint=${hint}
					.checked=${live(settings[name])}
					@change=${(event: Event) => this.#save(name, (event.target as HTMLInputElement).checked)}
				>${msg("Notify me")}</wa-switch>
				${name === "invitations" ? nothing : this.#renderLead(`${name}LeadMin`, settings)}
			</fieldset>`,
		);
	}

	#renderLead(name: LeadName, settings: NotificationSettings) {
		return html`<wa-select
			name=${name}
			label=${msg("How long before")}
			.value=${live(String(settings[name]))}
			@change=${(event: Event) => {
				const { value } = event.target as HTMLInputElement;
				const lead = LEAD_TIMES_MIN.find((min) => String(min) === value);
				if (lead) void this.#save(name, lead);
			}}
		>
			${LEAD_TIMES_MIN.map((min) => html`<wa-option value=${String(min)}>${leadLabel(min)}</wa-option>`)}
		</wa-select>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-notification-settings-view": PlanuNotificationSettingsView;
	}
}
