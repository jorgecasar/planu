/**
 * `needs-install`: iOS only offers notifications to the installed app.
 */
export type NotificationPermissionState =
	NotificationPermission | "unsupported" | "needs-install";

/** This device's permission to show notifications (ADR 0034). */
export interface NotificationPermissionPort {
	/** Never prompts. */
	state(): NotificationPermissionState;
	/**
	 * Prompts if still undecided. Call it straight from a user gesture, with
	 * the port already loaded: an `await` in between can lose the gesture.
	 */
	request(): Promise<NotificationPermissionState>;
}
