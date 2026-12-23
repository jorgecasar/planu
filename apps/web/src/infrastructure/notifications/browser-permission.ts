import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
import { platformOf } from "../../domain/install-state.js";
import { isStandalone, type StandaloneWindow } from "../install/standalone.js";

/** The parts of `window` the adapter reads, so tests need no browser APIs. */
export interface PermissionWindow extends StandaloneWindow {
	navigator: StandaloneWindow["navigator"] & {
		userAgent: string;
		maxTouchPoints?: number;
	};
	/** Missing where the browser has no notifications. */
	Notification?: {
		readonly permission: NotificationPermission;
		requestPermission(): Promise<NotificationPermission>;
	};
}

export function createBrowserPermission(
	win: PermissionWindow,
): NotificationPermissionPort {
	const state = (): NotificationPermissionState => {
		const { userAgent, maxTouchPoints } = win.navigator;
		// Before the API check: iOS Safari has no `Notification` at all.
		if (platformOf(userAgent, maxTouchPoints) === "ios" && !isStandalone(win))
			return "needs-install";
		return win.Notification?.permission ?? "unsupported";
	};

	return {
		state,
		async request() {
			if (state() === "default") await win.Notification?.requestPermission();
			return state();
		},
	};
}
