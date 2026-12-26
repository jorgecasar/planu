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
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import type { SessionUser } from "../../application/ports/session.js";
import { syncPushRegistration } from "../../application/push-registration.js";
import {
	CURRENT_CONSENT_VERSION,
	hasNoticeOn,
	LEAD_TIMES_MIN,
	type NotificationSettings,
	wantsPushToken,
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

const permissionText = (state: NotificationPermissionState): string => {
	const texts: Record<NotificationPermissionState, string> = {
		default: msg("This device has not been asked yet."),
		granted: msg(
			"This device allows notifications. To withdraw that, change the notification setting for this site in your browser or system settings.",
		),
		denied: msg(
			"Notifications are blocked on this device. To enable them, allow notifications for this site in your browser or system settings, then reload this page.",
		),
		unsupported: msg("This browser cannot show notifications."),
		"needs-install": msg(
			"On iPhone and iPad, first add planu to your Home Screen (Share, then Add to Home Screen) and open it from there.",
		),
	};
	return texts[state];
};

/**
 * Which notifications an account wants, and how early, plus this device's
 * permission to show them (ADR 0034).
 */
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

		/* In Spanish one line is wider than a 320 px window. */
		#allow::part(button) {
			block-size: auto;
			min-block-size: var(--wa-form-control-height);
			padding-block: var(--wa-space-2xs);
			white-space: normal;
		}
	`,
	];

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: notificationSettingsContext, subscribe: true })
	private port: NotificationSettingsPort | undefined;

	@consume({ context: notificationPermissionContext })
	private loadPermission:
		| (() => Promise<NotificationPermissionPort>)
		| undefined;

	@consume({ context: pushRegistrationContext, subscribe: true })
	private push: PushRegistrationPort | undefined;

	/** Last values known to be stored; `undefined` until they load. */
	@state() private stored: NotificationSettings | undefined;
	/** Shown instead of `stored` while it is being saved. */
	@state() private draft: NotificationSettings | undefined;
	/** Of the latest load or save; `undefined` while it runs. */
	@state() private outcome: "saved" | "failed" | undefined;
	/** Of this device; `undefined` until its port loads. */
	@state() private permission: NotificationPermissionState | undefined;

	#uid: string | undefined;
	/** Numbers loads and saves, to tell a late answer from the latest one. */
	#turn = 0;
	#storedTurn = 0;
	#permissionPort: NotificationPermissionPort | undefined;
	#permissionLoad: Promise<void> | undefined;
	/** Tail of the push syncs: they run one at a time, in order. */
	#pushSyncs: Promise<void> = Promise.resolve();

	override willUpdate(): void {
		// Once, and ahead of any click: the request cannot wait for a chunk. A
		// failed load is reported, and syncs waiting on it still run.
		this.#permissionLoad ??= this.loadPermission?.().then((port) => {
			this.#permissionPort = port;
			this.permission = port.state();
		}, reportError);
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
			// The view shows the failure and offers a retry.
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
		// Only turning a type on gives consent ("Allow" saves it by name).
		if (value === true && next.consentVersion < CURRENT_CONSENT_VERSION) {
			next.consentVersion = CURRENT_CONSENT_VERSION;
		}
		this.draft = next;
		this.outcome = undefined;
		// Ahead of the save: offline it stays pending.
		const keep = wantsPushToken(next);
		if (!name.endsWith("LeadMin")) this.#syncPush(keep);
		const [{ status }] = await Promise.allSettled([port.save(uid, next)]);
		// Offline, a later save can settle first: never step back from it.
		if (status === "fulfilled" && turn > this.#storedTurn) {
			this.#storedTurn = turn;
			this.stored = next;
		}
		if (turn !== this.#turn) return;
		this.draft = undefined;
		this.outcome = status === "fulfilled" ? "saved" : "failed";
		// A change that was not stored must not stay applied to this device.
		if (status === "rejected" && this.stored) {
			const kept = wantsPushToken(this.stored);
			if (kept !== keep) this.#syncPush(kept);
		}
	}

	/** A failure reaches Sentry's global handler and does not stop the next. */
	#syncPush(keepToken: boolean): void {
		const uid = this.#uid;
		const { push } = this;
		if (!uid || !push) return;
		this.#pushSyncs = this.#pushSyncs
			.then(() => this.#sendPush(push, uid, keepToken))
			.catch(reportError);
	}

	/** Dropped if the view or its account is gone by the time it can run. */
	async #sendPush(
		push: PushRegistrationPort,
		uid: string,
		keepToken: boolean,
	): Promise<void> {
		await this.#permissionLoad;
		if (!this.isConnected || this.user?.uid !== uid) return;
		await syncPushRegistration(push, {
			session: "active",
			uid,
			keepToken,
			permission: this.permission ?? "default",
			vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
		});
	}

	async #allow(): Promise<void> {
		// No `await` before it: Safari would drop the user gesture.
		const answer = this.#permissionPort?.request();
		// The button goes away and would take the focus with it.
		this.renderRoot.querySelector("h3")?.focus();
		this.permission = await answer;
		const current = this.draft ?? this.stored;
		if (this.permission !== "granted" || !current || !hasNoticeOn(current)) {
			return;
		}
		// A notice may have been on before this device could show it.
		if (wantsPushToken(current)) this.#syncPush(true);
		else await this.#save("consentVersion", CURRENT_CONSENT_VERSION);
	}

	override render() {
		const settings = this.draft ?? this.stored;
		return html`<section class="wa-stack" aria-labelledby="title">
			<h2 id="title" tabindex="-1">${msg("Notifications")}</h2>
			${settings ? this.#renderTypes(settings) : nothing}
			${settings || this.outcome ? nothing : html`<wa-spinner aria-label=${msg("Loading")}></wa-spinner>`}
			${this.outcome === "failed" ? this.#renderFailure(!settings) : nothing}
			<p role="status">${this.outcome === "saved" ? msg("Saved.") : nothing}</p>
			${this.#renderDevice()}
		</section>`;
	}

	#renderDevice() {
		const { permission } = this;
		return html`<section class="wa-stack" aria-labelledby="device-title">
			<h3 id="device-title" tabindex="-1">${msg("On this device")}</h3>
			<p>${msg("With your permission, this device could show the notifications you turn on above: invitations, and plans about to end or start.")}</p>
			<p id="device-state" role="status">${permission ? permissionText(permission) : nothing}</p>
			${permission === "default" ? html`<wa-button id="allow" class="wa-align-self-start" @click=${this.#allow}>${msg("Allow notifications on this device")}</wa-button>` : nothing}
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
