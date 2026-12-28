/**
 * HU-1089: a failed recalculation is retried, but not for ever.
 *
 * Contract of `./event-age.js`:
 *
 * - `MAX_EVENT_AGE_MS`: the fixed limit, in milliseconds.
 * - `isEventTooOld(eventTime, now)`: `eventTime` is the ISO string of the
 *   trigger event; true only when it is older than the limit.
 */
import { describe, expect, it } from "vitest";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const aged = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("event age limit", () => {
	it("is a fixed limit shorter than the platform's 24 hour retry window", async () => {
		await expect(import("./event-age.js")).resolves.toHaveProperty(
			"MAX_EVENT_AGE_MS",
		);
		const { MAX_EVENT_AGE_MS } = await import("./event-age.js");
		expect(MAX_EVENT_AGE_MS).toBeGreaterThanOrEqual(60_000);
		expect(MAX_EVENT_AGE_MS).toBeLessThan(24 * 60 * 60 * 1000);
	});

	it("accepts an event up to the limit and rejects an older one", async () => {
		await expect(import("./event-age.js")).resolves.toHaveProperty(
			"isEventTooOld",
		);
		const { MAX_EVENT_AGE_MS, isEventTooOld } = await import("./event-age.js");
		expect(isEventTooOld(aged(0), NOW)).toBe(false);
		expect(isEventTooOld(aged(MAX_EVENT_AGE_MS), NOW)).toBe(false);
		expect(isEventTooOld(aged(MAX_EVENT_AGE_MS + 1), NOW)).toBe(true);
	});
});
