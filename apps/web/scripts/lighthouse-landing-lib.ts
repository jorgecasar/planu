/**
 * Pure logic for `lighthouse-landing.mjs` (median, thresholds, report). Kept
 * free of I/O so it can be tested without Lighthouse. Only erasable TS syntax:
 * Node loads it directly (type stripping).
 */

export interface Run {
	/** Largest Contentful Paint, ms. */
	lcp: number;
	/** Cumulative Layout Shift, unitless. */
	cls: number;
	/** Total Blocking Time, ms. */
	tbt: number;
	/** Category score, 0..1. */
	accessibility: number;
	/** Category score, 0..1. */
	bestPractices: number;
}

export interface PageResult {
	page: string;
	median: Run;
	failures: string[];
}

export const THRESHOLDS = {
	lcp: 2500,
	cls: 0.1,
	accessibility: 1,
	bestPractices: 0.95,
} as const;

export function median(values: readonly number[]): number {
	if (values.length === 0) throw new Error("median of an empty list");
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const at = (i: number) => sorted[i] ?? 0;
	return sorted.length % 2 === 1 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

export function summarize(runs: readonly Run[]): Run {
	const of = (pick: (r: Run) => number) => median(runs.map(pick));
	return {
		lcp: of((r) => r.lcp),
		cls: of((r) => r.cls),
		tbt: of((r) => r.tbt),
		accessibility: of((r) => r.accessibility),
		bestPractices: of((r) => r.bestPractices),
	};
}

export function evaluate(page: string, med: Run): PageResult {
	const failures: string[] = [];
	if (med.lcp > THRESHOLDS.lcp) {
		failures.push(
			`${page}: LCP ${Math.round(med.lcp)} ms > ${THRESHOLDS.lcp} ms`,
		);
	}
	if (med.cls > THRESHOLDS.cls) {
		failures.push(`${page}: CLS ${med.cls} > ${THRESHOLDS.cls}`);
	}
	if (med.accessibility < THRESHOLDS.accessibility) {
		failures.push(
			`${page}: accessibility ${Math.round(med.accessibility * 100)} < ${THRESHOLDS.accessibility * 100}`,
		);
	}
	if (med.bestPractices < THRESHOLDS.bestPractices) {
		failures.push(
			`${page}: best-practices ${Math.round(med.bestPractices * 100)} < ${THRESHOLDS.bestPractices * 100}`,
		);
	}
	return { page, median: med, failures };
}

export function formatReport(
	results: readonly PageResult[],
	runs: number,
): string {
	const lines = [`Lighthouse mobile, median of ${runs} runs per page`];
	for (const { page, median: m } of results) {
		lines.push(
			`  ${page}  LCP ${Math.round(m.lcp)} ms  CLS ${m.cls}  TBT ${Math.round(m.tbt)} ms  a11y ${Math.round(m.accessibility * 100)}  best-practices ${Math.round(m.bestPractices * 100)}`,
		);
	}
	const failures = results.flatMap((r) => r.failures);
	if (failures.length === 0) lines.push("PASS");
	else lines.push("FAIL", ...failures.map((f) => `  - ${f}`));
	return lines.join("\n");
}
