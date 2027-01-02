import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	type CalendarFeedDeps,
	type FeedPlan,
	handleCalendarFeed,
} from "./calendar-feed.js";
import type { CalendarLinkRecord } from "./calendar-link.js";

const NOW = new Date("2026-12-26T10:00:00.000Z");
const MARKER_OWNER_HU1499 = "MARKER_OWNER_HU1499";
const MARKER_PLAN_HU1499 = "MARKER_PLAN_HU1499";
const MARKER_TITLE_HU1499 = "MARKER_TITLE_HU1499";
// 43 base64url characters matching the subscription link format.
const MARKER_ACTIVE_FEED = "a".repeat(43);
const MARKER_MISSING_FEED = "b".repeat(43);

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

function makeActiveLink(): CalendarLinkRecord {
	return {
		ownerUid: MARKER_OWNER_HU1499,
		tokenHash: sha256Hex(MARKER_ACTIVE_FEED),
		createdAt: new Date("2026-12-01T10:00:00.000Z"),
		expiresAt: new Date("2027-12-01T10:00:00.000Z"),
	};
}

function makePlan(): FeedPlan {
	return {
		id: MARKER_PLAN_HU1499,
		title: MARKER_TITLE_HU1499,
		startDate: new Date("2027-06-12T00:00:00.000Z"),
		endDate: new Date("2027-06-12T00:00:00.000Z"),
		allDay: true,
	};
}

function makeDeps(options: { reserveAllowed?: boolean } = {}): {
	deps: CalendarFeedDeps;
	order: string[];
	calls: {
		findByTokenHash: string[];
		reserve: Array<[string, number, Date]>;
		isAccountUsable: string[];
		listPlans: string[];
	};
} {
	const reserveAllowed = options.reserveAllowed ?? true;
	const order: string[] = [];
	const calls = {
		findByTokenHash: [] as string[],
		reserve: [] as Array<[string, number, Date]>,
		isAccountUsable: [] as string[],
		listPlans: [] as string[],
	};
	const deps: CalendarFeedDeps = {
		links: {
			findByTokenHash: async (hash: string) => {
				order.push("findByTokenHash");
				calls.findByTokenHash.push(hash);
				return hash === sha256Hex(MARKER_ACTIVE_FEED)
					? makeActiveLink()
					: undefined;
			},
		},
		store: {
			isAccountUsable: async (ownerUid: string) => {
				calls.isAccountUsable.push(ownerUid);
				return ownerUid === MARKER_OWNER_HU1499;
			},
			listPlans: async (ownerUid: string) => {
				order.push("listPlans");
				calls.listPlans.push(ownerUid);
				return [makePlan()];
			},
		},
		rateLimit: {
			reserve: async (key: string, cap: number, expiresAt: Date) => {
				order.push("reserve");
				calls.reserve.push([key, cap, expiresAt]);
				return reserveAllowed;
			},
		},
		now: () => NOW,
	};
	return { deps, order, calls };
}

describe("HU-1499 calendar feed lookup order", () => {
	it("returns an empty calendar without reserving a read when no link matches", async () => {
		const { deps, calls } = makeDeps({ reserveAllowed: true });

		const result = await handleCalendarFeed(
			{ token: MARKER_MISSING_FEED },
			deps,
		);

		expect(calls.findByTokenHash).toEqual([sha256Hex(MARKER_MISSING_FEED)]);
		expect(calls.reserve).toHaveLength(0);
		expect(calls.isAccountUsable).toHaveLength(0);
		expect(calls.listPlans).toHaveLength(0);
		expect(result.status).toBe(200);
		expect(result.headers["content-type"]).toContain("text/calendar");
		expect(result.headers["x-content-type-options"]).toBe("nosniff");
		expect(result.headers["referrer-policy"]).toBe("no-referrer");
		expect(result.headers["cache-control"]).toContain("must-revalidate");
		expect(result.body).toContain("BEGIN:VCALENDAR");
		expect(result.body).not.toContain("BEGIN:VEVENT");
	});

	it("reads the link before counting the read for an existing link", async () => {
		const { deps, order, calls } = makeDeps({ reserveAllowed: true });

		const result = await handleCalendarFeed(
			{ token: MARKER_ACTIVE_FEED },
			deps,
		);

		expect(order).toEqual(["findByTokenHash", "reserve", "listPlans"]);
		expect(calls.reserve).toHaveLength(1);
		expect(result.status).toBe(200);
		expect(result.headers["content-type"]).toContain("text/calendar");
		expect(result.body).toContain(MARKER_TITLE_HU1499);
	});

	it("reads the link before rejecting an existing link over the read limit", async () => {
		const { deps, order, calls } = makeDeps({ reserveAllowed: false });

		const result = await handleCalendarFeed(
			{ token: MARKER_ACTIVE_FEED },
			deps,
		);

		expect(order).toEqual(["findByTokenHash", "reserve"]);
		expect(calls.listPlans).toHaveLength(0);
		expect(result.status).toBe(429);
		expect(result.body).toBe("");
		expect(result.headers["cache-control"]).toBe("no-store");
		expect(result.headers["retry-after"]).toBe("3600");
		expect(result.headers["x-content-type-options"]).toBe("nosniff");
		expect(result.headers["referrer-policy"]).toBe("no-referrer");
	});
});
