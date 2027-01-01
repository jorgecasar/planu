import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Contract for HU-1329: serve a person's plans as a calendar feed (iCalendar).
 *
 * Public interface fixed by these tests (exported from `./calendar-feed.js`):
 * - `handleCalendarFeed(request, deps)` returns
 *   `{ status, headers, body }` for an HTTP GET feed.
 * - `request.token` is the raw token from the feed URL (the secret).
 * - `deps.links.findByTokenHash(hash)` resolves the link record
 *   `{ ownerUid, tokenHash, createdAt, expiresAt }` or `undefined`.
 * - `deps.store.isAccountUsable(ownerUid)` returns whether the account may be
 *   served (live + verified); false for disabled/deleted/unverified.
 * - `deps.store.listPlans(ownerUid)` returns the owner's plans (own and shared
 *   memberships) as records with at least `{ id, title, startDate?, endDate?,
 *   allDay?, plannedAt?, plannedDurationMin?, kind?, description?, location?,
 *   infoUrl?, timeZone? }`. Dates are `Date` values.
 * - `deps.rateLimit.reserve(key, cap, expiresAt)` atomically spends one read
 *   slot; false when over the limit.
 * - `deps.now()` gives the current time.
 *
 * The ics builder is a copy of `apps/web/src/domain/build-ics.ts` guarded by a
 * parity test, as ai-pricing.ts is (functions cannot import apps/web).
 */

const NOW = new Date("2026-12-26T10:00:00.000Z");
const MARKER_OWNER_UID = "MARKER_OWNER_UID_HU1329";
// Generator-shaped (43 base64url characters) and obviously not a real secret.
const MARKER_TOKEN = "m".repeat(43);
const MARKER_PLAN_A = "MARKER_PLAN_A_HU1329";
const MARKER_PLAN_B = "MARKER_PLAN_B_HU1329";
const MARKER_PLAN_C = "MARKER_PLAN_C_HU1329";
const MARKER_TITLE_A = "MARKER_TITLE_A_HU1329";
const MARKER_TITLE_B = "MARKER_TITLE_B_HU1329";
const MARKER_TITLE_C = "MARKER_TITLE_C_HU1329";

const sha256Hex = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

type LinkRecord = {
	ownerUid: string;
	tokenHash: string;
	createdAt: Date;
	expiresAt: Date;
};

type PlanRecord = {
	id: string;
	title: string;
	startDate?: Date | null;
	endDate?: Date | null;
	allDay?: boolean;
	plannedAt?: Date | null;
	plannedDurationMin?: number;
	kind?: "multiDay" | "window";
	description?: string;
	location?: string;
	infoUrl?: string;
	timeZone?: string;
};

type FeedResult = {
	status: number;
	headers: Record<string, string>;
	body: string;
};

type FeedDeps = {
	links: {
		findByTokenHash(tokenHash: string): Promise<LinkRecord | undefined>;
	};
	store: {
		isAccountUsable(ownerUid: string): Promise<boolean>;
		listPlans(ownerUid: string): Promise<PlanRecord[]>;
	};
	rateLimit: {
		reserve(key: string, cap: number, expiresAt: Date): Promise<boolean>;
	};
	now: () => Date;
};

const activeLink = (overrides: Partial<LinkRecord> = {}): LinkRecord => ({
	ownerUid: MARKER_OWNER_UID,
	tokenHash: sha256Hex(MARKER_TOKEN),
	createdAt: new Date("2026-12-01T10:00:00.000Z"),
	expiresAt: new Date("2027-12-01T10:00:00.000Z"),
	...overrides,
});

const datedPlan = (overrides: Partial<PlanRecord> = {}): PlanRecord => ({
	id: MARKER_PLAN_A,
	title: MARKER_TITLE_A,
	startDate: new Date("2027-06-12T00:00:00.000Z"),
	endDate: new Date("2027-06-12T00:00:00.000Z"),
	allDay: true,
	...overrides,
});

function makeDeps(overrides: Partial<FeedDeps> = {}): FeedDeps & {
	calls: {
		reserve: Array<[string, number, Date]>;
		listPlans: string[];
		findByTokenHash: string[];
	};
} {
	const calls = {
		reserve: [] as Array<[string, number, Date]>,
		listPlans: [] as string[],
		findByTokenHash: [] as string[],
	};
	const base: FeedDeps & {
		calls: {
			reserve: Array<[string, number, Date]>;
			listPlans: string[];
			findByTokenHash: string[];
		};
	} = {
		links: {
			findByTokenHash: async (hash: string) => {
				calls.findByTokenHash.push(hash);
				return hash === sha256Hex(MARKER_TOKEN) ? activeLink() : undefined;
			},
		},
		store: {
			isAccountUsable: async (ownerUid: string) =>
				ownerUid === MARKER_OWNER_UID,
			listPlans: async (ownerUid: string) => {
				calls.listPlans.push(ownerUid);
				return [datedPlan()];
			},
		},
		rateLimit: {
			reserve: async (key: string, cap: number, expiresAt: Date) => {
				calls.reserve.push([key, cap, expiresAt]);
				return true;
			},
		},
		now: () => NOW,
		calls,
	};
	return {
		...base,
		...overrides,
		links: { ...base.links, ...(overrides.links ?? {}) },
		store: { ...base.store, ...(overrides.store ?? {}) },
		rateLimit: { ...base.rateLimit, ...(overrides.rateLimit ?? {}) },
		calls,
	};
}

const FEED_MODULE = "./calendar-feed" + ".js";

async function loadHandler(): Promise<
	(request: { token: string }, deps: FeedDeps) => Promise<FeedResult>
> {
	await expect(import(FEED_MODULE)).resolves.toHaveProperty(
		"handleCalendarFeed",
	);
	const mod = (await import(FEED_MODULE)) as Record<string, unknown>;
	return mod["handleCalendarFeed"] as (
		request: { token: string },
		deps: FeedDeps,
	) => Promise<FeedResult>;
}

function expectNoPlans(result: FeedResult): void {
	expect(result.status).toBe(200);
	expect(result.headers["content-type"]).toContain("text/calendar");
	expect(result.body).toContain("BEGIN:VCALENDAR");
	expect(result.body).not.toContain("BEGIN:VEVENT");
}

function veventBlocks(body: string): string[] {
	return body
		.split("BEGIN:VEVENT")
		.slice(1)
		.map((chunk) => chunk.split("END:VEVENT")[0] ?? "");
}

describe("HU-1329 calendar feed", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("returns no plans when the link was revoked (unknown token)", async () => {
		const handleCalendarFeed = await loadHandler();
		const deps = makeDeps({
			links: { findByTokenHash: async () => undefined },
		});

		const result = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expectNoPlans(result);
	});

	it("returns own and shared plans that have a date or a chosen day", async () => {
		const handleCalendarFeed = await loadHandler();
		const deps = makeDeps({
			store: {
				isAccountUsable: async () => true,
				listPlans: async () => [
					datedPlan({
						id: MARKER_PLAN_A,
						title: MARKER_TITLE_A,
						startDate: new Date("2027-06-12T10:00:00.000Z"),
						endDate: new Date("2027-06-12T10:00:00.000Z"),
						allDay: true,
					}),
					{
						id: MARKER_PLAN_B,
						title: MARKER_TITLE_B,
						kind: "window",
						startDate: new Date("2027-07-01T00:00:00.000Z"),
						endDate: new Date("2027-07-10T00:00:00.000Z"),
						allDay: true,
						plannedAt: new Date("2027-07-05T18:00:00.000Z"),
						plannedDurationMin: 120,
					},
				],
			},
		});

		const result = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expect(result.status).toBe(200);
		expect(result.headers["content-type"]).toContain("text/calendar");
		expect(result.body).toContain("BEGIN:VCALENDAR");
		const events = veventBlocks(result.body);
		expect(events).toHaveLength(2);
		expect(result.body).toContain(MARKER_TITLE_A);
		expect(result.body).toContain(MARKER_TITLE_B);
		expect(result.body).toContain(`UID:${MARKER_PLAN_A}@`);
		expect(result.body).toContain(`UID:${MARKER_PLAN_B}@`);
	});

	it("excludes plans with no date and no chosen day", async () => {
		const handleCalendarFeed = await loadHandler();
		const deps = makeDeps({
			store: {
				isAccountUsable: async () => true,
				listPlans: async () => [
					datedPlan({ id: MARKER_PLAN_A, title: MARKER_TITLE_A }),
					{
						id: MARKER_PLAN_C,
						title: MARKER_TITLE_C,
						startDate: null,
						endDate: null,
						allDay: true,
					},
				],
			},
		});

		const result = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		const events = veventBlocks(result.body);
		expect(events).toHaveLength(1);
		expect(result.body).toContain(MARKER_TITLE_A);
		expect(result.body).not.toContain(MARKER_TITLE_C);
	});

	it("a plan no longer listed (left/membership gone) disappears on the next read", async () => {
		const handleCalendarFeed = await loadHandler();
		const plans: PlanRecord[] = [
			datedPlan({ id: MARKER_PLAN_A, title: MARKER_TITLE_A }),
			datedPlan({
				id: MARKER_PLAN_B,
				title: MARKER_TITLE_B,
				startDate: new Date("2027-08-01T00:00:00.000Z"),
				endDate: new Date("2027-08-01T00:00:00.000Z"),
			}),
		];
		const deps = makeDeps({
			store: {
				isAccountUsable: async () => true,
				listPlans: async () => [...plans],
			},
		});

		const before = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);
		expect(veventBlocks(before.body)).toHaveLength(2);
		expect(before.body).toContain(MARKER_TITLE_B);

		plans.splice(
			plans.findIndex((plan) => plan.id === MARKER_PLAN_B),
			1,
		);
		const after = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expect(veventBlocks(after.body)).toHaveLength(1);
		expect(after.body).toContain(MARKER_TITLE_A);
		expect(after.body).not.toContain(MARKER_TITLE_B);
	});

	it("unknown, revoked or expired link answer the same and with no data", async () => {
		const handleCalendarFeed = await loadHandler();
		const unknown = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ links: { findByTokenHash: async () => undefined } }),
		);
		const revoked = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ links: { findByTokenHash: async () => undefined } }),
		);
		const expired = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({
				links: {
					findByTokenHash: async () =>
						activeLink({
							expiresAt: new Date("2026-12-26T09:59:59.000Z"),
						}),
				},
			}),
		);

		expectNoPlans(unknown);
		expectNoPlans(revoked);
		expectNoPlans(expired);
		expect(unknown.status).toBe(revoked.status);
		expect(unknown.status).toBe(expired.status);
		expect(unknown.body).toBe(revoked.body);
		expect(unknown.body).toBe(expired.body);
		expect(unknown.headers["content-type"]).toBe(
			expired.headers["content-type"],
		);
	});

	it("a malformed token answers like an unknown link without calling findByTokenHash or the rate limiter", async () => {
		const handleCalendarFeed = await loadHandler();
		const unknown = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ links: { findByTokenHash: async () => undefined } }),
		);
		const deps = makeDeps();
		const result = await handleCalendarFeed({ token: "bad" }, deps);

		expect(result.status).toBe(unknown.status);
		expect(result.headers["content-type"]).toBe(
			unknown.headers["content-type"],
		);
		expect(result.body).toBe(unknown.body);
		expect(deps.calls.findByTokenHash).toHaveLength(0);
		expect(deps.calls.reserve).toHaveLength(0);
	});

	it("disabled, deleted or unverified account answers the same as an unknown link and exposes no data", async () => {
		const handleCalendarFeed = await loadHandler();
		const unknown = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ links: { findByTokenHash: async () => undefined } }),
		);
		const notUsable = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({
				store: {
					isAccountUsable: async () => false,
					listPlans: async () => [datedPlan()],
				},
			}),
		);

		expectNoPlans(unknown);
		expectNoPlans(notUsable);
		expect(notUsable.status).toBe(unknown.status);
		expect(notUsable.body).toBe(unknown.body);
		expect(notUsable.headers["content-type"]).toBe(
			unknown.headers["content-type"],
		);
	});
	it("rate limits requests per link and does not leak the secret in logs or limit keys", async () => {
		const handleCalendarFeed = await loadHandler();
		const logMessages: string[] = [];
		const logger = {
			info: (...args: unknown[]) => {
				logMessages.push(args.map(String).join(" "));
			},
			warn: (...args: unknown[]) => {
				logMessages.push(args.map(String).join(" "));
			},
			error: (...args: unknown[]) => {
				logMessages.push(args.map(String).join(" "));
			},
		};
		const deps = makeDeps({
			rateLimit: {
				reserve: async (key: string, cap: number, expiresAt: Date) => {
					deps.calls.reserve.push([key, cap, expiresAt]);
					return false;
				},
			},
		});
		(deps as FeedDeps & { log?: typeof logger }).log = logger;

		const result = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expect([200, 404, 429]).toContain(result.status);
		expect(result.body).not.toContain(MARKER_TITLE_A);
		expect(deps.calls.reserve.length).toBe(1);
		const [key] = deps.calls.reserve[0] ?? [""];
		expect(key).not.toContain(MARKER_TOKEN);
		expect(key).toContain(sha256Hex(MARKER_TOKEN));
		const joinedLogs = logMessages.join("\n");
		expect(joinedLogs).not.toContain(MARKER_TOKEN);
	});

	it("returns 429 with no VCALENDAR body, no-store, and Retry-After seconds left in the window", async () => {
		const handleCalendarFeed = await loadHandler();
		const deps = makeDeps({
			rateLimit: {
				reserve: async () => false,
			},
		});

		const result = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expect(result.status).toBe(429);
		expect(result.body).not.toContain("BEGIN:VCALENDAR");
		expect(result.body).not.toContain("BEGIN:VEVENT");
		expect(result.headers["cache-control"]).toBe("no-store");
		const retryAfter = Number(result.headers["retry-after"]);
		expect(Number.isFinite(retryAfter)).toBe(true);
		expect(retryAfter).toBeGreaterThan(0);
		// Fixed one-hour window: at NOW (10:00:00Z) 3600 seconds remain in the window.
		expect(retryAfter).toBe(3600);
	});

	it("keeps the same UID for a plan across reads so it is not duplicated", async () => {
		const handleCalendarFeed = await loadHandler();
		const deps = makeDeps({
			store: {
				isAccountUsable: async () => true,
				listPlans: async () => [
					datedPlan({ id: MARKER_PLAN_A, title: MARKER_TITLE_A }),
				],
			},
		});

		const first = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);
		const second = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		const uidLine = (body: string) =>
			body.split(/\r?\n/).find((line) => line.startsWith("UID:"));
		const firstUid = uidLine(first.body);
		const secondUid = uidLine(second.body);
		expect(firstUid).toBeDefined();
		expect(firstUid).toBe(secondUid);
		expect(firstUid).toContain(MARKER_PLAN_A);
	});

	it("bounds the cost of repeated reads (cache signal present and stable)", async () => {
		const handleCalendarFeed = await loadHandler();
		let listCount = 0;
		const deps = makeDeps({
			store: {
				isAccountUsable: async () => true,
				listPlans: async () => {
					listCount += 1;
					return [datedPlan()];
				},
			},
		});

		const first = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);
		const second = await handleCalendarFeed({ token: MARKER_TOKEN }, deps);

		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		const cacheHeader =
			first.headers["cache-control"] ?? first.headers["etag"] ?? "";
		expect(cacheHeader.length).toBeGreaterThan(0);
		expect(
			second.headers["cache-control"] ?? second.headers["etag"] ?? "",
		).toBe(cacheHeader);
		expect(second.body).toBe(first.body);
		expect(listCount).toBeGreaterThan(0);
		expect(listCount).toBeLessThanOrEqual(2);
	});

	it("sends nosniff and no-referrer on every response and must-revalidate on 200", async () => {
		const handleCalendarFeed = await loadHandler();
		const ok = await handleCalendarFeed({ token: MARKER_TOKEN }, makeDeps());
		const unknown = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ links: { findByTokenHash: async () => undefined } }),
		);
		const limited = await handleCalendarFeed(
			{ token: MARKER_TOKEN },
			makeDeps({ rateLimit: { reserve: async () => false } }),
		);

		for (const result of [ok, unknown, limited]) {
			expect(result.headers["x-content-type-options"]).toBe("nosniff");
			expect(result.headers["referrer-policy"]).toBe("no-referrer");
		}
		expect(ok.headers["cache-control"]).toContain("private");
		expect(ok.headers["cache-control"]).toContain("max-age=3600");
		expect(ok.headers["cache-control"]).toContain("must-revalidate");
		expect(unknown.headers["cache-control"]).toContain("must-revalidate");
	});
});

const WEB_ICS_MODULE = "../../web/src/domain/build-ics.js";
const LOCAL_ICS_MODULE = "./build-ics.js";

describe("calendar feed ics builder copy guard (HU-1329)", () => {
	it("does not emit the ics URL property for a javascript: URL", async () => {
		await expect(import(LOCAL_ICS_MODULE)).resolves.toHaveProperty("buildIcs");
		const local = (await import(LOCAL_ICS_MODULE)) as Record<string, unknown>;
		const buildLocal = local["buildIcs"] as (
			events: unknown[],
			options: { now: Date },
		) => string;

		const ics = buildLocal(
			[
				{
					id: MARKER_PLAN_A,
					title: MARKER_TITLE_A,
					startDate: new Date("2027-06-12T00:00:00.000Z"),
					endDate: new Date("2027-06-12T00:00:00.000Z"),
					allDay: true,
					infoUrl: "javascript:MARKER_URL",
				},
			],
			{ now: new Date("2026-12-26T10:00:00.000Z") },
		);

		expect(ics).toContain("BEGIN:VEVENT");
		expect(ics).not.toContain("URL:");
		expect(ics).not.toContain("javascript:MARKER_URL");
	});

	it("keeps a local buildIcs copy with the same UID/domain contract as the web builder", async () => {
		const web = (await import(
			/* @vite-ignore */ new URL(WEB_ICS_MODULE, import.meta.url).href
		)) as Record<string, unknown>;
		await expect(import(LOCAL_ICS_MODULE)).resolves.toHaveProperty("buildIcs");
		const local = (await import(LOCAL_ICS_MODULE)) as Record<string, unknown>;

		expect(typeof local["buildIcs"]).toBe("function");
		expect(typeof local["escapeText"]).toBe("function");

		const buildWeb = web["buildIcs"] as (
			events: unknown[],
			options: { now: Date },
		) => string;
		const buildLocal = local["buildIcs"] as (
			events: unknown[],
			options: { now: Date },
		) => string;
		const event = {
			id: MARKER_PLAN_A,
			title: MARKER_TITLE_A,
			startDate: new Date("2027-06-12T00:00:00.000Z"),
			endDate: new Date("2027-06-12T00:00:00.000Z"),
			allDay: true,
		};
		const now = new Date("2026-12-26T10:00:00.000Z");
		const webIcs = buildWeb([event], { now });
		const localIcs = buildLocal([event], { now });

		expect(localIcs).toContain(`UID:${MARKER_PLAN_A}@planu.app`);
		expect(localIcs).toContain("BEGIN:VCALENDAR");
		expect(localIcs).toContain("BEGIN:VEVENT");
		expect(localIcs.match(/UID:[^\r\n]+/g)).toEqual(
			webIcs.match(/UID:[^\r\n]+/g),
		);
		expect(localIcs).toContain("DTSTAMP:20261226T100000Z");
	});

	it("strips C1 controls and unicode line separators from ics text output", async () => {
		await expect(import(LOCAL_ICS_MODULE)).resolves.toHaveProperty("buildIcs");
		const local = (await import(LOCAL_ICS_MODULE)) as Record<string, unknown>;
		const buildLocal = local["buildIcs"] as (
			events: unknown[],
			options: { now: Date },
		) => string;

		const ics = buildLocal(
			[
				{
					id: MARKER_PLAN_A,
					title: `A\u0085B\u2028C\u2029D\u009FE`,
					description: `F\u0080G`,
					location: "H\u009BI",
					startDate: new Date("2027-06-12T00:00:00.000Z"),
					endDate: new Date("2027-06-12T00:00:00.000Z"),
					allDay: true,
				},
			],
			{ now: new Date("2026-12-26T10:00:00.000Z") },
		);

		expect(ics).not.toMatch(/[\u0080-\u009F\u2028\u2029]/);
		expect(ics).toContain("SUMMARY:ABCDE");
		expect(ics).toContain("DESCRIPTION:FG");
		expect(ics).toContain("LOCATION:HI");
	});
});
