import { dayKey } from "./shown-time-zone.js";

/** Midnight UTC of a YYYY-MM-DD key: every day lasts 24 hours there. */
const utcDay = (key: string): number => Date.parse(`${key}T00:00:00Z`);

/**
 * Calendar days from the viewer's today to `date`'s day in `timeZone` (the
 * viewer's without it). Negative for past days; DST does not count.
 */
export function daysUntil(date: Date, now: Date, timeZone?: string): number {
	return (utcDay(dayKey(date, timeZone)) - utcDay(dayKey(now))) / 86_400_000;
}
