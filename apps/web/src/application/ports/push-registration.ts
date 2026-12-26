import { createContext } from "@lit/context";

/** This device's push token, stored per account (ADR 0034). */
export interface PushRegistrationPort {
	/** Gets this device's token with the public VAPID key and stores it. */
	register(uid: string, vapidKey: string): Promise<void>;
	/** Deletes this device's token, if any, and the browser's push subscription. */
	unregister(uid: string): Promise<void>;
}

export const pushRegistrationContext = createContext<PushRegistrationPort>(
	Symbol("planu-push-registration"),
);
