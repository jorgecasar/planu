import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import {
	handleSuggestEventInfo,
	type SuggestEventInfoDeps,
} from "./suggest-event-info.js";
import type { SuggestInfoRequest } from "./suggest-info-ai.js";
import {
	infoUrlKey,
	normalizeInfoUrl,
	type SuggestedInfo,
	suggestedInfoExpiresAt,
} from "./suggested-info.js";

const DAY = 86_400_000;
const NOW = new Date("2026-12-25T10:00:00Z");
const END = new Date("2027-01-10T22:00:00Z");
const UID = "MARKER_UID_HU910";
const OTHER = "MARKER_OTHER_HU910";
const EID = "MARKER_EVENT_HU910";
const U = "https://example.com/fest?a=1&b=2";
const RAW = "  HTTPS://Example.COM:443/fest/?b=2&utm_source=ig&a=1#top  ";
const KEYS = "expiresAt,infoUrl,infoUrlKey,links,sources,updatedAt".split(",");
const BAD_URLS = "javascript:alert(1) ftp://a.test/e https://a:b@a.test/e";
const MARKERS =
	"MARKER_PATH_HU910 MARKER_TITLE_HU910 MARKER_LOC_HU910 example.com";
const at = (ms: number) => new Date(NOW.getTime() + ms);
const exp = suggestedInfoExpiresAt;

interface Ev {
	memberIds?: string[];
	isPublic?: boolean;
	infoUrl?: string;
	endDate?: Date | null;
	title?: string;
	location?: string;
}

const okAuth = { uid: UID, token: { email_verified: true, premium: true } };
const ev = (over: Partial<Ev> = {}): Ev => ({
	memberIds: [UID],
	isPublic: true,
	infoUrl: U,
	endDate: END,
	...over,
});
const infoFor = async (url = U, expiresAt = exp(END)) => {
	const u = normalizeInfoUrl(url) ?? url;
	return {
		infoUrlKey: (await infoUrlKey(u)) ?? "0".repeat(64),
		infoUrl: u,
		links: [{ label: "Tickets", url: "https://tickets.example.com/fest" }],
		sources: [{ title: "Fest", url: u }],
		updatedAt: NOW,
		expiresAt,
	};
};
const setup = (events: Record<string, Ev>, cached: SuggestedInfo[] = []) => {
	const evMap = new Map(Object.entries(events));
	const cacheMap = new Map(cached.map((x) => [x.infoUrlKey, x]));
	const d: SuggestEventInfoDeps = {
		events: { get: vi.fn(async (id: string) => evMap.get(id)) },
		cache: {
			get: vi.fn(async (k: string) => cacheMap.get(k)),
			set: vi.fn(async (x: SuggestedInfo) => {
				cacheMap.set(x.infoUrlKey, x);
			}),
		},
		generate: vi.fn(async ({ infoUrl, expiresFrom }: SuggestInfoRequest) =>
			infoFor(infoUrl, exp(expiresFrom ?? NOW)),
		),
		now: () => NOW,
	};
	return { d, cacheMap };
};
const one = (e: Ev = ev(), c: SuggestedInfo[] = []) => setup({ [EID]: e }, c);
const call = function (
	d: SuggestEventInfoDeps,
	data: unknown = { eventId: EID },
	auth?: { uid: string; token: Record<string, unknown> } | null,
) {
	// An omitted `auth` means `okAuth`; an explicit `null`/`undefined` means
	// unauthenticated. Default parameters collapse both, so `arguments.length`
	// tells them apart.
	const realAuth = arguments.length >= 3 ? (auth ?? undefined) : okAuth;
	return handleSuggestEventInfo({ auth: realAuth, data }, d);
};
const err = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) =>
			e instanceof HttpsError ? [e.code, e.message, e.details] : ["other"],
	);
const code = (p: Promise<unknown>) => err(p).then((e) => e?.[0]);
const c = (f: unknown) => (f as Mock).mock.calls.length;
const counts = (d: SuggestEventInfoDeps) =>
	[d.events.get, d.cache.get, d.cache.set, d.generate].map(c);

afterEach(() => vi.restoreAllMocks());

describe("handleSuggestEventInfo", () => {
	it("requires auth, verified email, premium claim, and valid eventId", async () => {
		const { d } = one(ev(), [await infoFor()]);
		const req = { eventId: EID };
		expect(await code(call(d, req, undefined))).toBe("unauthenticated");
		for (const v of [undefined, false, "true"]) {
			const a = { uid: UID, token: { email_verified: v, premium: true } };
			const b = { uid: UID, token: { email_verified: true, premium: v } };
			expect(await code(call(d, req, a))).toBe("permission-denied");
			expect(await code(call(d, req, b))).toBe("permission-denied");
		}
		const ids = ["", " ", 42, "a/b"].map((eventId) => ({ eventId }));
		for (const x of [null, {}, ...ids])
			expect(await code(call(d, x))).toBe("invalid-argument");
		expect(counts(d)).toEqual([0, 0, 0, 0]);
	});

	it("returns the same error when event is missing or caller is not a member", async () => {
		const foreign: Record<string, Ev> = {
			pub: ev({ memberIds: [OTHER] }),
			priv: { memberIds: [OTHER], isPublic: false },
			nomem: { isPublic: true, infoUrl: U },
		};
		const { d } = setup(foreign, [await infoFor()]);
		const missing = await err(call(d, { eventId: "none" }));
		expect(missing?.[0]).toBe("permission-denied");
		for (const eventId of Object.keys(foreign))
			expect(await err(call(d, { eventId }))).toEqual(missing);
		expect(counts(d).slice(1)).toEqual([0, 0, 0]);
	});

	it("rejects non-public events or invalid infoUrl before cache or AI", async () => {
		const bad: Ev[] = [
			{ memberIds: [UID], infoUrl: U },
			ev({ isPublic: false }),
			ev({ isPublic: "true" as unknown as boolean }),
			{ memberIds: [UID], isPublic: true },
			...["", "   ", ...BAD_URLS.split(" ")].map((infoUrl) => ev({ infoUrl })),
		];
		for (const event of bad) {
			const { d } = one(event, [await infoFor()]);
			expect(await code(call(d))).toBe("failed-precondition");
			expect(counts(d)).toEqual([1, 0, 0, 0]);
		}
	});

	it("returns a live cache hit and regenerates on miss or expired cache", async () => {
		const key = (await infoUrlKey(U)) as string;
		const live = await infoFor(U, at(1));
		const hit = one(ev({ memberIds: [OTHER, UID], infoUrl: RAW }), [live]);
		expect(await call(hit.d)).toEqual(live);
		expect(hit.d.cache.get).toHaveBeenCalledWith(key);
		expect(counts(hit.d)).toEqual([1, 1, 0, 0]);
		const stales = [[], [await infoFor(U, NOW)], [await infoFor(U, at(-1000))]];
		const want = await infoFor(U, exp(END));
		for (const stale of stales) {
			const { d, cacheMap } = one(ev({ infoUrl: RAW }), stale);
			const res = await call(d);
			const stored = cacheMap.get(key);
			const gen = { userId: UID, infoUrl: U, expiresFrom: END };
			expect(d.generate).toHaveBeenCalledWith(gen);
			expect([res, stored]).toEqual([want, want]);
			const keys = Object.keys(stored ?? {}).sort();
			expect([keys, counts(d)]).toEqual([KEYS, [1, 1, 1, 1]]);
		}
	});

	it("computes TTL from endDate or now, skips past expiry, and blocks bad docs", async () => {
		const recent = at(-10 * DAY);
		const live: [Ev, Date][] = [
			[{ memberIds: [UID], isPublic: true, infoUrl: U }, NOW],
			[ev({ endDate: null }), NOW],
			[ev({ endDate: recent }), recent],
		];
		for (const [event, ref] of live) {
			const { d, cacheMap } = one(event);
			const res = await call(d);
			const got = [res.expiresAt, cacheMap.get(res.infoUrlKey)?.expiresAt];
			expect(got).toEqual([exp(ref), exp(ref)]);
		}
		for (const days of [31, 30]) {
			const endDate = at(-days * DAY);
			const { d, cacheMap } = one(ev({ endDate }));
			const res = await call(d);
			expect(res.expiresAt).toEqual(exp(endDate));
			expect([cacheMap.size, ...counts(d)]).toEqual([0, 1, 1, 0, 1]);
		}
		const { d: bad, cacheMap: badMap } = one();
		const dirty = { ...(await infoFor()), uid: UID, eventId: EID } as never;
		vi.mocked(bad.generate).mockResolvedValue(dirty);
		expect([await code(call(bad)), badMap.size]).toEqual(["internal", 0]);
	});

	it("never logs infoUrl or event fields on success or failure", async () => {
		const lvls = ["debug", "info", "warn", "error", "log"] as const;
		const spies = lvls.map((l) =>
			vi.spyOn(logger, l).mockImplementation(() => {}),
		);
		const event = ev({
			infoUrl: "https://example.com/MARKER_PATH_HU910",
			title: "MARKER_TITLE_HU910",
			location: "MARKER_LOC_HU910",
		});
		const { d } = one(event);
		await call(d);
		await call(d);
		const fail = (e: unknown) => {
			const { d: f } = one(event);
			vi.mocked(f.generate).mockRejectedValue(e);
			return call(f);
		};
		const lim = new HttpsError("resource-exhausted", "limit");
		expect(await code(fail(lim))).toBe("resource-exhausted");
		await fail(new Error("boom")).catch(() => {});
		const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
		for (const m of MARKERS.split(" ")) expect(logged).not.toContain(m);
	});
});
