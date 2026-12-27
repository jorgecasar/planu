import { consume } from "@lit/context";
import { LitElement } from "lit";
import { customElement, state } from "lit/decorators.js";
import { userContext } from "../../application/context.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";

/**
 * Keeps the stored time zone up to date (HU-1084): the server schedules no
 * alert without it, and settings saved before HU-1015 have none. Once per
 * session, for accounts that accepted alerts. Renders nothing.
 */
@customElement("planu-tz")
export class PlanuTimeZoneSync extends LitElement {
	static override styles = [webAwesomeStyles];

	@consume({ context: userContext, subscribe: true })
	@state()
	private user: SessionUser | null | undefined;

	@consume({ context: notificationSettingsContext, subscribe: true })
	@state()
	private port: NotificationSettingsPort | undefined;

	/** Account already checked; cleared on sign out. */
	#uid: string | undefined;

	override willUpdate(): void {
		const uid = this.user?.uid;
		if (!uid) this.#uid = undefined;
		if (!this.port || !uid || uid === this.#uid) return;
		this.#uid = uid;
		void this.#sync(this.port, uid).catch(reportError);
	}

	async #sync(port: NotificationSettingsPort, uid: string): Promise<void> {
		const settings = await port.load(uid);
		const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
		if (settings.consentVersion === 0 || settings.timeZone === timeZone) return;
		// Signed out or switched account while loading: not ours to write.
		if (this.user?.uid !== uid) return;
		// save() in infrastructure/firebase/account-export-adapter.ts adds
		// `timeZone` itself, so the loaded settings go back unchanged.
		await port.save(uid, settings);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-tz": PlanuTimeZoneSync;
	}
}
