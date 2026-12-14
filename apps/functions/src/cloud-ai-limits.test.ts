import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, parseLimits, slotsFor } from "./cloud-ai-limits.js";

describe("parseLimits", () => {
	it("reads valid numbers per window", () => {
		expect(parseLimits('{"hour":3,"day":9,"week":30,"month":90}')).toEqual({
			hour: 3,
			day: 9,
			week: 30,
			month: 90,
		});
	});

	it("falls back per window, never failing open", () => {
		for (const raw of ["", "nope", "[]", "null", "{}"]) {
			expect(parseLimits(raw), raw).toEqual(DEFAULT_LIMITS);
		}
		expect(
			parseLimits('{"hour":0,"day":-1,"week":1.5,"month":"9","x":1}'),
		).toEqual(DEFAULT_LIMITS);
		expect(parseLimits('{"hour":1e9,"day":7}')).toEqual({
			...DEFAULT_LIMITS,
			day: 7,
		});
	});
});

describe("slotsFor", () => {
	const limits = { hour: 1, day: 2, week: 3, month: 4 };

	it("names one counter per window, in UTC", () => {
		// Sunday 2026-12-13 23:30 UTC: the week started Monday the 7th.
		const slots = slotsFor(new Date("2026-12-13T23:30:00Z"), limits);
		expect(slots).toEqual([
			{ window: "hour", key: "h2026121323", cap: 1 },
			{ window: "day", key: "d20261213", cap: 2 },
			{ window: "week", key: "w20261207", cap: 3 },
			{ window: "month", key: "m202612", cap: 4 },
		]);
	});

	it("moves to a new week on Monday and across a year boundary", () => {
		expect(slotsFor(new Date("2026-12-14T00:00:00Z"), limits)[2]?.key).toBe(
			"w20261214",
		);
		expect(slotsFor(new Date("2027-01-01T10:00:00Z"), limits)[2]?.key).toBe(
			"w20261228",
		);
	});
});
