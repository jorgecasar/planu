import { createContext } from "@lit/context";
import type { NotificationSettings } from "../../domain/notification-settings.js";

/** Notification preferences, stored per account. */
export interface NotificationSettingsPort {
	/** Resolves with everything off when nothing valid is stored. */
	load(uid: string): Promise<NotificationSettings>;
	save(uid: string, settings: NotificationSettings): Promise<void>;
}

export const notificationSettingsContext = createContext<
	NotificationSettingsPort | undefined
>("notification-settings");
