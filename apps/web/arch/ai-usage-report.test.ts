import { describe, expect, test } from "vitest";

/**
 * The pure part of `scripts/ai-usage-report.js` (ADR 0024): reads no network
 * and no files. Prices come from `apps/web/src/domain/ai-pricing.ts`.
 */
const lib = await import(
	new URL("../../../scripts/ai-usage-report-lib.js", import.meta.url).href
);

const MODEL = "gemini-2.5-flash-lite";
const doc = (
	over: Record<string, unknown> = {},
	at = "2026-12-10T10:00:00Z",
) => ({
	name: "projects/planu-app/databases/planu/documents/aiUsage/abc",
	fields: {
		userId: { stringValue: "uid-1" },
		model: { stringValue: MODEL },
		promptTokenCount: { integerValue: "1000000" },
		candidatesTokenCount: { integerValue: "1000000" },
		totalTokenCount: { integerValue: "2000000" },
		createdAt: { timestampValue: at },
		...over,
	},
});

describe("parseDocument", () => {
	test("reads the typed values of the REST API", () => {
		const row = lib.parseDocument(doc());
		expect(row).toMatchObject({
			userId: "uid-1",
			model: MODEL,
			promptTokens: 1_000_000,
			candidatesTokens: 1_000_000,
			totalTokens: 2_000_000,
		});
		expect(row.createdAt.toISOString()).toBe("2026-12-10T10:00:00.000Z");
	});

	test("a document without a valid date or counts is skipped", () => {
		expect(
			lib.parseDocument(doc({ createdAt: { nullValue: null } })),
		).toBeUndefined();
		expect(lib.parseDocument({ name: "x" })).toBeUndefined();
	});
});

describe("periodKey (UTC)", () => {
	const date = new Date("2026-12-13T23:30:00Z");
	test("day, month and ISO week", () => {
		expect(lib.periodKey(date, "day")).toBe("2026-12-13");
		expect(lib.periodKey(date, "month")).toBe("2026-12");
		expect(lib.periodKey(date, "week")).toBe("2026-W50");
	});
	test("the ISO week can belong to the neighbouring year", () => {
		expect(lib.periodKey(new Date("2027-01-01T00:00:00Z"), "week")).toBe(
			"2026-W53",
		);
		expect(lib.periodKey(new Date("2024-12-30T00:00:00Z"), "week")).toBe(
			"2025-W01",
		);
	});
});

describe("userLabel", () => {
	test("a short hash prefix, never the uid", () => {
		const label = lib.userLabel("uid-1");
		expect(label).toMatch(/^[0-9a-f]{8}$/);
		expect(label).toBe(lib.userLabel("uid-1"));
		expect(label).not.toContain("uid");
	});
	test("anonymised rows are grouped as deleted accounts", () => {
		expect(lib.userLabel("deleted")).toBe("deleted accounts");
	});
});

describe("aggregate", () => {
	const rows = [
		lib.parseDocument(doc()),
		lib.parseDocument(doc({}, "2026-12-10T20:00:00Z")),
		lib.parseDocument(
			doc({ userId: { stringValue: "deleted" } }, "2026-12-11T00:00:00Z"),
		),
		lib.parseDocument(
			doc({ model: { stringValue: "other" } }, "2026-12-11T01:00:00Z"),
		),
	];

	test("per period and user: generations, tokens and estimated cost", () => {
		const day = lib.aggregate(rows, "day");
		const first = day.find(
			(r: { period: string; user: string }) =>
				r.period === "2026-12-10" && r.user === lib.userLabel("uid-1"),
		);
		expect(first.generations).toBe(2);
		expect(first.totalTokens).toBe(4_000_000);
		// 2 x (1M x 0.10 + 1M x 0.40) USD
		expect(first.cost).toBeCloseTo(1.0, 10);
		const deleted = day.find(
			(r: { user: string }) => r.user === "deleted accounts",
		);
		expect(deleted.generations).toBe(1);
	});

	test("a model without a price counts its tokens but adds no cost, and is reported", () => {
		const month = lib.aggregate(rows, "month");
		const total = month.reduce(
			(sum: number, r: { cost: number }) => sum + r.cost,
			0,
		);
		expect(total).toBeCloseTo(1.5, 10);
		expect(
			month.reduce(
				(sum: number, r: { unpriced: number }) => sum + r.unpriced,
				0,
			),
		).toBe(1);
	});
});

describe("what-if", () => {
	const at = (day: number, hour: number) =>
		`2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
	// 0.5 USD per generation (1M in + 1M out)
	const rows = [
		lib.parseDocument(doc({}, at(1, 1))),
		lib.parseDocument(doc({}, at(1, 2))),
		lib.parseDocument(doc({}, at(1, 3))),
		lib.parseDocument(doc({}, at(2, 1))),
		lib.parseDocument(doc({ userId: { stringValue: "uid-2" } }, at(2, 2))),
	];

	test("free quota: the first N generations per user and period are on us", () => {
		const result = lib.freeQuota(rows, { period: "day", free: 2 });
		// day 1 uid-1: 3 gens -> 2 free; day 2 uid-1: 1; day 2 uid-2: 1
		expect(result.freeGenerations).toBe(4);
		expect(result.freeCost).toBeCloseTo(2.0, 10);
		expect(result.userPeriods).toBe(3);
		expect(result.costPerUserPeriod).toBeCloseTo(2.0 / 3, 10);
		expect(result.beyondFreeGenerations).toBe(1);
	});

	test("subscription: cost per user and month against the price", () => {
		const result = lib.subscription(rows, { price: 2 });
		const one = result.users.find(
			(u: { user: string }) => u.user === lib.userLabel("uid-1"),
		);
		expect(one.avgMonthlyCost).toBeCloseTo(2.0, 10);
		expect(one.avgMonthlyMargin).toBeCloseTo(0, 10);
		const two = result.users.find(
			(u: { user: string }) => u.user === lib.userLabel("uid-2"),
		);
		expect(two.avgMonthlyMargin).toBeCloseTo(1.5, 10);
		expect(result.userMonths).toBe(2);
		expect(result.totalMargin).toBeCloseTo(1.5, 10);
	});

	test("deleted accounts are not a subscriber: left out of the subscription", () => {
		const withDeleted = [
			...rows,
			lib.parseDocument(doc({ userId: { stringValue: "deleted" } }, at(3, 1))),
		];
		expect(lib.subscription(withDeleted, { price: 2 }).users).toHaveLength(2);
	});
});

describe("parseArgs", () => {
	test("no defaults are invented: free quota needs its period, numbers must be valid", () => {
		expect(lib.parseArgs([])).toEqual({});
		expect(
			lib.parseArgs(["--free", "5", "--period", "week", "--price", "4.5"]),
		).toEqual({
			free: 5,
			period: "week",
			price: 4.5,
		});
		expect(() => lib.parseArgs(["--free", "5"])).toThrow(/--period/);
		expect(() => lib.parseArgs(["--price", "-1"])).toThrow(/--price/);
		expect(() => lib.parseArgs(["--free", "x", "--period", "day"])).toThrow(
			/--free/,
		);
		expect(() => lib.parseArgs(["--nope"])).toThrow(/Unknown/);
	});
});

describe("byModel", () => {
	test("groups generations, distinct users, tokens and cost per model", () => {
		const rows = [
			lib.parseDocument(doc()),
			lib.parseDocument(doc({}, "2026-12-10T20:00:00Z")),
			lib.parseDocument(
				doc({ model: { stringValue: "other" } }, "2026-12-11T01:00:00Z"),
			),
		];
		const groups = lib.byModel(rows);
		const other = groups.find((g: { model: string }) => g.model === "other");
		expect(groups).toHaveLength(2);
		expect(other.generations).toBe(1);
		expect(other.users).toBe(1);
		expect(other.unpriced).toBe(1);
		const text = lib.formatReport(rows, {});
		expect(text).toMatch(/Per model/);
		expect(text).toMatch(/other\t.*\(1 unpriced: cost incomplete\)/);
		expect(text).not.toContain("uid-1");
	});
});

describe("formatReport", () => {
	test("says USD and ESTIMATE, and never prints the uid", () => {
		const rows = [lib.parseDocument(doc())];
		const text = lib.formatReport(rows, {});
		expect(text).toMatch(/ESTIMATE/);
		expect(text).toMatch(/USD/);
		expect(text).toMatch(/unverified/);
		expect(text).not.toContain("uid-1");
		expect(text).toContain(lib.userLabel("uid-1"));
	});
});
