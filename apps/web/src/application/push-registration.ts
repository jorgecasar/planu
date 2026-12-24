import type { NotificationPermissionState } from "./ports/notification-permission.js";
import type { PushRegistrationPort } from "./ports/push-registration.js";

export type PushRegistrationState =
	| {
			session: "active";
			uid: string;
			invitations: boolean;
			permission: NotificationPermissionState;
			vapidKey?: string | undefined;
	  }
	| {
			session: "signed-out" | "expired";
			uid: string;
	  };

/**
 * Keeps this device's push token in step with the invitation notice.
 * Turning the notice off or signing out deletes it; an expired session
 * leaves it alone, since the account still wants its notices.
 */
export async function syncPushRegistration(
	port: PushRegistrationPort,
	state: PushRegistrationState,
): Promise<void> {
	if (state.session !== "active") {
		if (state.session === "signed-out") await port.unregister(state.uid);
		return;
	}
	if (!state.invitations) {
		await port.unregister(state.uid);
		return;
	}
	const vapidKey = state.vapidKey?.trim();
	if (state.permission !== "granted" || !vapidKey) return;
	await port.register(state.uid, vapidKey);
}
