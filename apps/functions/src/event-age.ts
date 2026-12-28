/**
 * HU-1089: a failed recalculation is retried, but not for ever.
 *
 * `MAX_EVENT_AGE_MS` is the fixed age limit, in milliseconds, beyond which a
 * failed alert recalculation is not retried. It is shorter than the platform's
 * 24 hour retry window, so retries always end before the platform gives up.
 */
export const MAX_EVENT_AGE_MS = 3_600_000;

/** True only when `eventTime` happened more than the limit before `now`. */
export const isEventTooOld = (eventTime: string, now: Date): boolean =>
	now.getTime() - new Date(eventTime).getTime() > MAX_EVENT_AGE_MS;
