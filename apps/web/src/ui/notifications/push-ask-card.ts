import { consume } from "@lit/context";
import { localized, msg } from "@lit/localize";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
	notificationPermissionContext,
	notificationSettingsContext,
	userContext,
} from "../../application/context.js";
import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import type { SessionUser } from "../../application/ports/session.js";
import { syncPushRegistration } from "../../application/push-registration.js";
import {
	CURRENT_CONSENT_VERSION,
	type NotificationSettings,
	wantsPushToken,
} from "../../domain/notification-settings.js";

/** "Not now", remembered for this device and not for the account. */
const DISMISSED_KEY = "planu.push-ask.dismissed";
/** Its own memory: refusing one offer does not refuse the other. */
const EVENTS_DISMISSED_KEY = "planu.push-ask.events-dismissed";

const wasDismissed = (key: string): boolean => {
	try {
		return localStorage.getItem(key) !== null;
	} catch {
		// Blocked storage: nothing was remembered.
		return false;
	}
};

const rememberDismissal = (key: string): void => {
	try {
		localStorage.setItem(key, "1");
	} catch {
		// The card may come back on the next visit; nothing else is lost.
	}
};

const HOME_DISMISSED_KEY = "planu.push-ask.home-dismissed";

/** Which notices an offer is about. */
type Offer = "invitations" | "events" | "all";

/** The notices each offer turns on; event alerts leave invitations alone. */
const NOTICES: Record<Offer, Partial<NotificationSettings>> = {
	invitations: { invitations: true },
	events: { starting: true, expiring: true },
	all: { invitations: true, starting: true, expiring: true },
};

const DISMISSED_KEYS: Record<Offer, string> = {
	invitations: DISMISSED_KEY,
	events: EVENTS_DISMISSED_KEY,
	all: HOME_DISMISSED_KEY,
};

/** The offer of everything is only for somebody who never decided. */
const isSettled = (settings: NotificationSettings, offer: Offer): boolean => {
	if (offer === "all") return settings.consentVersion > 0;
	const on =
		offer === "events"
			? settings.starting && settings.expiring
			: settings.invitations;
	return on && settings.consentVersion >= CURRENT_CONSENT_VERSION;
};

/**
 * Offers to turn on the invitation notice on this device (HU-955), the event
 * alerts with `eventAlerts` (HU-957), or all of them with `allNotices`
 * (HU-1073). It renders nothing unless there is something to offer, and the permission prompt only opens from its button.
 * Fires `planu-push-ask-close` when it leaves after a click, so the host can
 * move the focus.
 *
 * Light DOM, as the inbox page: the root it lands in carries the shared Web
 * Awesome sheets, so a host must provide them.
 */
@localized()
@customElement("planu-push-ask-card")
export class PlanuPushAskCard extends LitElement {
	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	/** Offers the event alerts instead of the invitation notice. */
	@property({ type: Boolean }) eventAlerts = false;

	/** Offers every notice to somebody who has not decided yet. */
	@property({ type: Boolean }) allNotices = false;

	/** Replaces the default title,to reuse the card elsewhere. */
	@property() heading = "";

	/** Replaces the default explanation. */
	@property() description = "";

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: notificationSettingsContext, subscribe: true })
	private settingsPort: NotificationSettingsPort | undefined;

	@consume({ context: notificationPermissionContext })
	private loadPermission:
		| (() => Promise<NotificationPermissionPort>)
		| undefined;

	@consume({ context: pushRegistrationContext, subscribe: true })
	private push: PushRegistrationPort | undefined;

	/** `undefined` until the port loads. */
	@state() private permission: NotificationPermissionState | undefined;
	/** `undefined` until they load. */
	@state() private settings: NotificationSettings | undefined;
	@state() private closed = false;
	@state() private failed = false;

	#uid: string | undefined;
	#permissionPort: NotificationPermissionPort | undefined;
	#permissionRequested = false;
	#asking = false;

	get #kind(): Offer {
		if (this.allNotices) return "all";
		return this.eventAlerts ? "events" : "invitations";
	}

	override willUpdate(): void {
		// Read here: the properties are not set when the fields initialise.
		if (!this.hasUpdated) {
			this.closed = wasDismissed(DISMISSED_KEYS[this.#kind]);
		}
		this.#loadPermissionPort();
		const uid = this.user?.uid;
		if (!this.settingsPort || uid === this.#uid) return;
		this.#uid = uid;
		this.settings = undefined;
		if (uid) void this.#loadSettings(this.settingsPort, uid);
	}

	/** Ahead of any click: the request cannot wait for a chunk. */
	#loadPermissionPort(): void {
		if (this.#permissionRequested || !this.loadPermission) return;
		this.#permissionRequested = true;
		this.loadPermission().then((port) => {
			this.#permissionPort = port;
			this.permission = port.state();
		}, reportError);
	}

	async #loadSettings(
		port: NotificationSettingsPort,
		uid: string,
	): Promise<void> {
		try {
			const settings = await port.load(uid);
			if (uid === this.#uid) this.settings = settings;
		} catch (error) {
			// Without them there is nothing safe to offer.
			reportError(error);
		}
	}

	#offer(): "ask" | "install" | undefined {
		const { permission, settings } = this;
		if (!this.user || this.closed || !settings) return undefined;
		const kind = this.#kind;
		if (kind === "all" && isSettled(settings, kind)) return undefined;
		if (permission === "needs-install") return "install";
		if (permission === "default") return "ask";
		if (permission !== "granted") return undefined;
		return isSettled(settings, kind) ? undefined : "ask";
	}

	#close(): void {
		this.closed = true;
		this.dispatchEvent(
			new CustomEvent("planu-push-ask-close", { bubbles: true }),
		);
	}

	#dismiss(): void {
		rememberDismissal(DISMISSED_KEYS[this.#kind]);
		this.#close();
	}

	async #activate(): Promise<void> {
		if (this.#asking) return;
		this.#asking = true;
		try {
			// No `await` before it: Safari would drop the user gesture.
			const answer = await this.#permissionPort?.request();
			this.permission = answer;
			if (answer === "granted") await this.#turnOn();
			// Refused for good: leave, so the host can move the focus.
			else if (!this.closed && !this.#offer()) this.#close();
		} catch (error) {
			// Back on screen, so the person can try again.
			this.failed = true;
			this.closed = false;
			reportError(error);
		} finally {
			this.#asking = false;
		}
	}

	/** Records the consent and the device, as the settings page does. */
	async #turnOn(): Promise<void> {
		const { settings, settingsPort } = this;
		const uid = this.#uid;
		if (!settings || !settingsPort || !uid) return;
		const next = {
			...settings,
			...NOTICES[this.#kind],
			consentVersion: CURRENT_CONSENT_VERSION,
		};
		this.failed = false;
		// Hidden and registered ahead of the save: offline it stays pending.
		this.closed = true;
		const registered = this.#syncPush(uid, true);
		try {
			await settingsPort.save(uid, next);
		} catch (error) {
			// A change that was not stored must not stay applied to this device.
			await registered;
			await this.#syncPush(uid, wantsPushToken(settings));
			throw error;
		}
		// Announced only once stored: a failed save brings the card back.
		this.#close();
		await registered;
	}

	/** A failure is reported and does not stop the activation. */
	async #syncPush(uid: string, keepToken: boolean): Promise<void> {
		// Signed out or switched accounts while saving: nothing left to sync.
		if (!this.push || this.user?.uid !== uid) return;
		await syncPushRegistration(this.push, {
			session: "active",
			uid,
			keepToken,
			permission: "granted",
			vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
		}).catch(reportError);
	}

	#renderActions(offer: "ask" | "install") {
		return html`<div class="wa-cluster">
			${
				offer === "ask"
					? html`<button type="button" class="wa-brand" @click=${this.#activate}>${msg("Turn on")}</button>`
					: nothing
			}
			<button type="button" class="wa-plain" @click=${this.#dismiss}>${msg("Not now")}</button>
		</div>`;
	}

	#defaultTitle(): string {
		if (this.#kind === "all") return msg("Turn on alerts");
		return this.#kind === "events"
			? msg("Notifications")
			: msg("Invitation notifications");
	}

	#defaultDescription(): string {
		if (this.#kind === "all") {
			return msg(
				"planu can alert you about all your events, before they start and end, and when someone invites you. You can turn it off in the notification settings.",
			);
		}
		return this.#kind === "events"
			? msg(
					"planu can remind you about all your events. You can turn it off in the notification settings.",
					{ id: "ed" },
				)
			: msg(
					"planu can notify you when someone invites you to a plan. You can turn it off in the notification settings.",
				);
	}

	#renderBody(offer: "ask" | "install") {
		return html`<p>${this.description || this.#defaultDescription()}</p>
			${
				offer === "install"
					? html`<p>${msg("On iPhone or iPad, first add planu to your Home Screen: tap Share, then Add to Home Screen, and open it from there.")}</p>`
					: nothing
			}
			${this.failed ? html`<p role="alert">${msg("The change could not be saved. Please try again.")}</p>` : nothing}`;
	}

	override render() {
		const offer = this.#offer();
		if (!offer) return nothing;
		const title = this.heading || this.#defaultTitle();
		return html`<style>
				planu-push-ask-card {
					display: block;
				}
				planu-push-ask-card > section {
					padding: var(--wa-space-l);
					margin-block-end: var(--wa-space-m);
					color: var(--wa-color-text-normal);
					background: var(--wa-color-surface-raised);
					border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
					border-radius: var(--wa-border-radius-l);
				}
				/* A theme switch must not pass through unreadable colours. */
				planu-push-ask-card button {
					transition: none;
				}
				planu-push-ask-card p {
					margin: 0;
				}
			</style>
			<section class="wa-stack" aria-label=${title}>
				<p><strong>${title}</strong></p>
				${this.#renderBody(offer)} ${this.#renderActions(offer)}
			</section>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-push-ask-card": PlanuPushAskCard;
	}
}
