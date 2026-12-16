import { describe, expect, test } from "vitest";
import {
	evaluate,
	formatReport,
	median,
	type Run,
	summarize,
	THRESHOLDS,
} from "../scripts/lighthouse-landing-lib";

/**
 * Pure logic of `scripts/lighthouse-landing.mjs`: median of runs, threshold
 * comparison and report text. Lighthouse itself is never run here.
 */

const run = (over: Partial<Run> = {}): Run => ({
	lcp: 1800,
	cls: 0,
	tbt: 0,
	accessibility: 1,
	bestPractices: 1,
	...over,
});

describe("median", () => {
	test("median of 5 is the middle value, not the mean", () => {
		expect(median([9000, 1000, 1200, 1100, 1300])).toBe(1200);
	});

	test("median of an even count averages the two middle values", () => {
		expect(median([4, 1, 3, 2])).toBe(2.5);
	});

	test("does not mutate its input", () => {
		const values = [3, 1, 2];
		median(values);
		expect(values).toEqual([3, 1, 2]);
	});

	test("refuses an empty list", () => {
		expect(() => median([])).toThrow();
	});
});

describe("summarize", () => {
	test("takes the median of every metric independently", () => {
		const runs = [1000, 3000, 1500, 9000, 1200].map((lcp) => run({ lcp }));
		expect(summarize(runs).lcp).toBe(1500);
	});

	test("one outlier run does not fail the page", () => {
		const runs = [run(), run(), run({ lcp: 9000 }), run(), run()];
		expect(evaluate("/", summarize(runs)).failures).toEqual([]);
	});
});

describe("evaluate", () => {
	test("passes at exactly the limits", () => {
		const at = run({
			lcp: THRESHOLDS.lcp,
			cls: THRESHOLDS.cls,
			bestPractices: 0.95,
		});
		expect(evaluate("/", at).failures).toEqual([]);
	});

	test.each([
		["LCP", { lcp: 2501 }, "2501"],
		["CLS", { cls: 0.11 }, "0.11"],
		["accessibility", { accessibility: 0.98 }, "98"],
		["best-practices", { bestPractices: 0.9 }, "90"],
	])(
		"fails %s and the message names metric, page and value",
		(metric, over, value) => {
			const { failures } = evaluate("/en/", run(over));
			expect(failures).toHaveLength(1);
			expect(failures[0]).toContain(metric);
			expect(failures[0]).toContain("/en/");
			expect(failures[0]).toContain(value);
		},
	);

	test("reports every failing metric", () => {
		const { failures } = evaluate("/", run({ lcp: 4000, cls: 0.5 }));
		expect(failures).toHaveLength(2);
	});
});

describe("formatReport", () => {
	test("lists each page and ends with the verdict", () => {
		const ok = evaluate("/", run());
		const ko = evaluate("/es/", run({ lcp: 3000 }));
		const text = formatReport([ok, ko], 5);
		expect(text).toContain("/es/");
		expect(text).toContain("median of 5");
		expect(text).toMatch(/FAIL/);
		expect(formatReport([ok], 5)).toMatch(/PASS/);
	});
});
