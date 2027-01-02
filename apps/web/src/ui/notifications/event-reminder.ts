// Unused here, both: the first keeps `button` reachable from the same places as
// `spinner` (one preload stub, not two); the second keeps Web Awesome's popup
// code in the `dropdown` chunk instead of splitting it into an unbudgeted one.
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import "@awesome.me/webawesome/dist/components/switch/switch.js";
import { consume } from "@lit/context";
import { localized, msg, str } from "@lit/localize";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import {
	eventReminderContext,
	notificationPermissionContext,
	notificationSettingsContext,
	userContext,
} from "../../application/context.js";
import type { EventReminderPort } from "../../application/ports/event-reminder.js";
import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	type EventReminder,
	reminderMilestones,
} from "../../domain/event-reminder.js";
import {
	LEAD_TIMES_MIN,
	leadLabel,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
import { getLocale } from "../../i18n/localization.js";
import { NOTIFICATIONS_PATH } from "../auth/guard.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import "./push-ask-card.js";

/** The viewer's own notification for one event: on or off, and how early. */
@localized()
@customElement("planu-event-reminder")
export class PlanuEventReminder extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				margin-block-start: var(--wa-space-m);
			}
		`,
	];

	@property({ attribute: false }) event!: StoredEvent;

	@consume({ context: userContext, subscribe: true })
	private user: SessionUser | null | undefined;

	@consume({ context: eventReminderContext, subscribe: true })
	private port: EventReminderPort | undefined;

	@consume({ context: notificationSettingsContext, subscribe: true })
	private settingsPort: NotificationSettingsPort | undefined;

	@consume({ context: notificationPermissionContext })
	private loadPermission:
		| (() => Promise<NotificationPermissionPort>)
		| undefined;

	/** `undefined` until the port loads. */
	@state() private permission: NotificationPermissionState | undefined;
	/** The alert was switched on here: time to offer the notifications. */
	@state() private switchedOn = false;

	/** Last value known to be stored; `undefined` until it loads. */
	@state() private stored: EventReminder | undefined;
	/** Shown instead of `stored` while it is being saved. */
	@state() private draft: EventReminder | undefined;
	@state() private settings: NotificationSettings | undefined;
	@state() private failed: "load" | "save" | undefined;

	#permissionPort: NotificationPermissionPort | undefined;
	#permissionRequested = false;
	/** Event and account of the latest load. */
	#loaded = "";
	/** Numbers loads and saves, to tell a late answer from the latest one. */
	#turn = 0;

	/** Why there can be no notification; empty when there can. */
	#blocker(): string {
		// The rules deny an unverified account both the read and the write.
		if (this.user && !this.user.emailVerified) {
			// Short id: the generated 17-character key alone broke the `es` budget.
			return msg("Verify your email to get notifications.", { id: "v" });
		}
		const { startDate, endDate } = this.event;
		return startDate || endDate ? "" : msg("No date yet");
	}

	override willUpdate(): void {
		this.#loadPermissionPort();
		const uid = this.user?.uid;
		const ready = uid && this.port && this.settingsPort && !this.#blocker();
		const key = ready ? JSON.stringify([this.event.id, uid]) : "";
		if (key === this.#loaded) return;
		this.#loaded = key;
		void this.#load();
	}

	#loadPermissionPort(): void {
		if (this.#permissionRequested || !this.loadPermission) return;
		this.#permissionRequested = true;
		this.loadPermission().then((port) => {
			this.#permissionPort = port;
			this.permission = port.state();
		}, reportError);
	}

	/** The card may have changed both the permission and the account. */
	async #refresh(): Promise<void> {
		// The card is leaving: keep the focus inside the element.
		this.shadowRoot?.querySelector<HTMLElement>("wa-switch")?.focus();
		this.permission = this.#permissionPort?.state();
		const uid = this.user?.uid;
		const loaded = this.#loaded;
		if (!uid || !this.settingsPort) return;
		try {
			const settings = await this.settingsPort.load(uid);
			if (loaded === this.#loaded) this.settings = settings;
		} catch (error) {
			// The explanation stays, as before the card.
			reportError(error);
		}
	}

	/** Whether an alert for this event would reach this device. */
	#reaches(settings: NotificationSettings): boolean {
		const notice = this.event.startDate ? "starting" : "expiring";
		return (
			this.permission === "granted" &&
			settings.consentVersion > 0 &&
			settings[notice]
		);
	}

	async #load(): Promise<void> {
		const { port, settingsPort, event } = this;
		const uid = this.user?.uid;
		const turn = ++this.#turn;
		this.stored = undefined;
		this.draft = undefined;
		this.settings = undefined;
		this.failed = undefined;
		this.switchedOn = false;
		if (!this.#loaded || !port || !settingsPort || !uid) return;
		try {
			const [stored, settings] = await Promise.all([
				port.load(event.id, uid),
				settingsPort.load(uid),
			]);
			if (turn !== this.#turn) return;
			this.stored = stored;
			this.settings = settings;
		} catch {
			// The element shows the failure and keeps the switch disabled.
			if (turn === this.#turn) this.failed = "load";
		}
	}

	async #save(next: EventReminder): Promise<void> {
		const { port, event } = this;
		const uid = this.user?.uid;
		if (!port || !uid) return;
		const turn = ++this.#turn;
		this.draft = next;
		this.failed = undefined;
		const [{ status }] = await Promise.allSettled([
			port.save(event.id, uid, next),
		]);
		if (turn !== this.#turn) return;
		// Dropping the draft puts the controls back to what is stored.
		this.draft = undefined;
		if (status === "fulfilled") this.stored = next;
		else this.failed = "save";
	}

	/** The lead time chosen for this event, or the account's one. */
	#lead(settings: NotificationSettings): (typeof LEAD_TIMES_MIN)[number] {
		const fallback = this.event.startDate
			? settings.startingLeadMin
			: settings.expiringLeadMin;
		return (this.draft ?? this.stored)?.notifyLeadMin ?? fallback;
	}

	#onToggle(change: Event): void {
		const { checked } = change.target as HTMLInputElement;
		const { settings } = this;
		if (!settings) return;
		this.switchedOn = checked;
		void this.#save({
			notify: checked,
			notifyLeadMin: this.#lead(settings),
		});
	}

	#onLead(change: Event): void {
		const { value } = change.target as HTMLInputElement;
		const notifyLeadMin = LEAD_TIMES_MIN.find((min) => String(min) === value);
		if (notifyLeadMin) void this.#save({ notify: true, notifyLeadMin });
	}

	#renderLead(settings: NotificationSettings) {
		return html`<wa-select
			label=${msg("How long before")}
			.value=${live(String(this.#lead(settings)))}
			@change=${this.#onLead}
		>
			${LEAD_TIMES_MIN.map((min) => html`<wa-option value=${String(min)}>${leadLabel(min, getLocale())}</wa-option>`)}
		</wa-select>`;
	}

	/** When the alert arrives, or why it will not, once the permission is known. */
	#renderAlert(settings: NotificationSettings) {
		if (!this.permission) return this.#renderLead(settings);
		return this.#reaches(settings)
			? this.#renderArrival(settings)
			: this.#renderBlocked(settings);
	}

	/** The next alert still to come, in the browser's time zone, in words. */
	#arrival(settings: NotificationSettings): string {
		const leadMin = this.#lead(settings);
		const kind = this.event.startDate ? "starting" : "expiring";
		const next = reminderMilestones(
			this.event,
			{ startingLeadMin: leadMin, expiringLeadMin: leadMin },
			Intl.DateTimeFormat().resolvedOptions().timeZone,
		).find((m) => m.kind === kind && m.at.getTime() > Date.now());
		if (!next) return msg("That time has already passed.", { id: "tp" });
		return this.#arrivalSentence(next.at, leadMin);
	}

	#arrivalSentence(at: Date, leadMin: (typeof LEAD_TIMES_MIN)[number]): string {
		const locale = getLocale();
		const day = new Intl.DateTimeFormat(locale, {
			weekday: "long",
			day: "numeric",
			month: "long",
		}).format(at);
		const time = new Intl.DateTimeFormat(locale, {
			hour: "numeric",
			minute: "2-digit",
		}).format(at);
		// An end date also has a reminder the day before, not tied to the lead.
		if (this.#isDayBeforeReminder(at, leadMin)) {
			return msg(str`It will arrive on ${day} at ${time}.`, { id: "ao" });
		}
		const lead = leadLabel(leadMin, locale);
		return msg(str`It will arrive ${lead} before, on ${day} at ${time}.`, {
			id: "aw",
		});
	}

	#isDayBeforeReminder(at: Date, leadMin: number): boolean {
		const { startDate, endDate, allDay } = this.event;
		if (startDate || !endDate) return false;
		// All-day events count from 09:00 local.
		const end = allDay ? new Date(endDate).setHours(9, 0, 0, 0) : +endDate;
		return at.getTime() !== end - leadMin * 60_000;
	}

	#renderArrival(settings: NotificationSettings) {
		return html`<wa-callout variant="neutral">
			<div class="wa-stack">
				<strong>${msg("Alert", { id: "al" })}</strong>
				<span>${this.#arrival(settings)}</span>
				${this.#renderLead(settings)}
			</div>
		</wa-callout>`;
	}

	/** Says why the alert cannot reach this device, and offers to fix it. */
	#renderBlocked(settings: NotificationSettings) {
		const reason =
			this.permission === "granted"
				? msg("This kind of alert is off.", { id: "ko" })
				: msg("Notifications are not allowed here.", { id: "na" });
		const card = html`<planu-push-ask-card
			.eventAlerts=${true}
			@planu-push-ask-close=${this.#refresh}
		></planu-push-ask-card>`;
		return html`${this.#renderLead(settings)}
			<wa-callout variant="warning" role="status">
				${msg("This device will not receive it.", { id: "nr" })} ${reason}
				<a href=${NOTIFICATIONS_PATH}>${msg("Turn them on", { id: "to" })}</a>
			</wa-callout>
			${this.switchedOn ? card : nothing}`;
	}

	#renderFailure() {
		if (!this.failed) return nothing;
		return html`<wa-callout variant="danger" role="alert">
			${
				this.failed === "load"
					? msg("Your settings could not be loaded.")
					: msg("The change could not be saved. Please try again.")
			}
		</wa-callout>`;
	}

	/** `live()`: after a failed save the control is not as Lit last painted it. */
	override render() {
		const blocker = this.#blocker();
		const reminder = blocker ? undefined : (this.draft ?? this.stored);
		const { settings } = this;
		return html`<div class="wa-stack">
			<wa-switch
				hint=${blocker}
				?disabled=${!reminder}
				.checked=${live(reminder?.notify ?? false)}
				@change=${this.#onToggle}
			>${msg("Notify me")}</wa-switch>
			${reminder?.notify && settings ? this.#renderAlert(settings) : nothing}
			${this.#renderFailure()}
		</div>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-event-reminder": PlanuEventReminder;
	}
}
