import { z } from "zod";

/** Allowed lead times, in minutes: 1h, 3h, 1, 2, 3 and 7 days. */
export const LEAD_TIMES_MIN = [60, 180, 1440, 2880, 4320, 10080] as const;

/** Version of the notification consent text currently in effect (ADR 0034, point 6). */
export const CURRENT_CONSENT_VERSION = 1;

export const notificationSettingsSchema = z.object({
	invitations: z.boolean(),
	expiring: z.boolean(),
	starting: z.boolean(),
	expiringLeadMin: z.literal(LEAD_TIMES_MIN),
	startingLeadMin: z.literal(LEAD_TIMES_MIN),
	/** Version of the consent text accepted; 0 means none. */
	consentVersion: z.int().nonnegative(),
	updatedAt: z.date().nullable(),
});

export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const defaultNotificationSettings = (): NotificationSettings => ({
	invitations: false,
	expiring: false,
	starting: false,
	expiringLeadMin: 2880,
	startingLeadMin: 1440,
	consentVersion: 0,
	updatedAt: null,
});

/**
 * Reads stored settings. Anything short of a complete, valid document turns
 * every alert off: an alert is never sent on a guess.
 */
export const parseNotificationSettings = (
	data: unknown,
): NotificationSettings => {
	const result = notificationSettingsSchema.safeParse(data);
	return result.success ? result.data : defaultNotificationSettings();
};
