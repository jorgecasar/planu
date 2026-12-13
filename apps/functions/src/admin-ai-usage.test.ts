import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";
import {
	type AdminAiUsageDeps,
	clampDays,
	handleAdminAiUsage,
	type UsageRow,
} from "./admin-ai-usage.js";

const NOW = new Date("2026-12-13T10:00:00Z");
const admin = { uid: "admin-1", token: { admin: true } };
const label = (uid: string) =>
	createHash("sha256").update(uid).digest("hex").slice(0, 8);

const row = (over: Partial<UsageRow> = {}): UsageRow => ({
	userId: "u1",
	model: "gemini-2.5-flash-lite",
	promptTokenCount: 1000,
	candidatesTokenCount: 500,
	totalTokenCount: 1500,
	...over,
});

function deps(
	rows: UsageRow[] = [],
	over: Partial<AdminAiUsageDeps> = {},
): AdminAiUsageDeps {
	return {
		usage: { since: vi.fn(async () => ({ rows, truncated: false })) },
		getClaims: vi.fn(async () => ({ admin: true })),
		now: () => NOW,
		...over,
	};
}

async function code(promise: Promise<unknown>): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof HttpsError ? error.code : "other";
	}
	return undefined;
}

describe("clampDays", () => {
	it("keeps whole numbers in 1..90 and clamps the rest", () => {
		expect(clampDays(7)).toBe(7);
		expect(clampDays(0)).toBe(1);
		expect(clampDays(-5)).toBe(1);
		expect(clampDays(1000)).toBe(90);
		expect(clampDays(2.7)).toBe(2);
	});
	it("defaults to 30 when absent or not a finite number", () => {
		expect(clampDays(undefined)).toBe(30);
		expect(clampDays("7")).toBe(30);
		expect(clampDays(Number.NaN)).toBe(30);
	});
});

describe("handleAdminAiUsage", () => {
	it("rejects no session and non-admins without reading", async () => {
		const d = deps();
		expect(await code(handleAdminAiUsage({ data: {} }, d))).toBe(
			"unauthenticated",
		);
		expect(
			await code(
				handleAdminAiUsage({ auth: { uid: "u", token: {} }, data: {} }, d),
			),
		).toBe("permission-denied");
		expect(d.usage.since).not.toHaveBeenCalled();
	});

	it("rejects a request that is not an object or has bad days", async () => {
		expect(
			await code(handleAdminAiUsage({ auth: admin, data: "x" }, deps())),
		).toBe("invalid-argument");
	});

	it("queries only the window, clamped", async () => {
		const d = deps();
		await handleAdminAiUsage({ auth: admin, data: { days: 9999 } }, d);
		const since = vi.mocked(d.usage.since).mock.calls[0]?.[0];
		expect(since).toEqual(new Date("2026-09-14T10:00:00Z"));
	});

	it("aggregates per user with hashed labels, tokens, generations and cost", async () => {
		const d = deps([
			row(),
			row(),
			row({
				userId: "u2",
				promptTokenCount: 2_000_000,
				totalTokenCount: 2_000_500,
				candidatesTokenCount: 500,
			}),
		]);
		const result = await handleAdminAiUsage(
			{ auth: admin, data: { days: 7 } },
			d,
		);
		expect(result.days).toBe(7);
		const u1 = result.users.find((u) => u.user === label("u1"));
		expect(u1).toMatchObject({
			generations: 2,
			totalTokens: 3000,
			unpriced: 0,
		});
		expect(u1?.cost).toBeCloseTo((2 * (1000 * 0.1 + 500 * 0.4)) / 1e6, 10);
		const u2 = result.users.find((u) => u.user === label("u2"));
		expect(u2?.cost).toBeCloseTo((2_000_000 * 0.1 + 500 * 0.4) / 1e6, 10);
		// Most expensive first.
		expect(result.users[0]?.user).toBe(label("u2"));
		expect(JSON.stringify(result)).not.toContain('"u1"');
	});

	it("groups anonymised rows as deleted accounts", async () => {
		const d = deps([row({ userId: "deleted" }), row({ userId: "deleted" })]);
		const result = await handleAdminAiUsage({ auth: admin, data: {} }, d);
		expect(result.users).toHaveLength(1);
		expect(result.users[0]).toMatchObject({
			user: "deleted accounts",
			deleted: true,
			generations: 2,
		});
	});

	it("counts unknown-model rows as unpriced, not as zero cost, and flags verification", async () => {
		const d = deps([row({ model: "mystery-model" }), row()]);
		const result = await handleAdminAiUsage({ auth: admin, data: {} }, d);
		expect(result.users[0]).toMatchObject({ generations: 2, unpriced: 1 });
		expect(result.pricing).toEqual([
			{ model: "gemini-2.5-flash-lite", priced: true, verified: false },
			{ model: "mystery-model", priced: false, verified: false },
		]);
		expect(result.currency).toBe("USD");
	});

	it("reports truncation", async () => {
		const d = deps([], {
			usage: { since: vi.fn(async () => ({ rows: [], truncated: true })) },
		});
		expect(
			(await handleAdminAiUsage({ auth: admin, data: {} }, d)).truncated,
		).toBe(true);
	});
});
