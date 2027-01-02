import { HttpsError } from "firebase-functions/v2/https";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import { estimateCost } from "./ai-pricing.js";
import { DEFAULT_LIMITS } from "./cloud-ai-limits.js";
import type { ModelPlan } from "./cloud-ai-model.js";
import { type PageResponse, USER_AGENT } from "./read-page.js";
import {
	generateSuggestedInfo,
	type SuggestInfoDeps,
} from "./suggest-info-ai.js";
import {
	infoUrlKey,
	MAX_SUGGESTED_LINKS,
	suggestedInfoExpiresAt,
} from "./suggested-info.js";

const NOW = new Date("2026-12-24T10:15:00Z");
const END = new Date("2027-01-10T22:00:00Z");
const UID = "MARKER_UID_HU909";
const U = "https://example.com/fest";
const T = "https://tickets.example.com/fest";
const M1 = "gemini-3.1-flash-lite";
const M2 = "gemini-2.5-flash-lite";
const IP = { address: "93.184.216.34", family: 4 as const };
const PRIV = { address: "10.0.0.5", family: 4 as const };
const PRICE = { in: 0.275, out: 1.65 };
const P1: ModelPlan = { model: M1, price: PRICE };
const P404 = { ...P1, fallback: { model: M2, price: PRICE } };
const j = JSON.stringify;
const DATA = {
	links: [{ label: "Tickets", url: T }],
	sources: [{ title: "Fest", url: U }],
};
const PAGE = `<title>Fest</title><p>See ${T}</p><a href="https://h.test">x</a>`;
const BAD_URLS = "ftp://a.test http://localhost http://169.254.169.254";
const TOK = {
	promptTokenCount: 1000,
	candidatesTokenCount: 500,
	totalTokenCount: 1500,
};
const html = (s: string, status = 200): PageResponse => ({
	status,
	headers: { "content-type": "text/html; charset=utf-8" },
	body: (async function* () {
		yield new TextEncoder().encode(s);
	})(),
});
const deps = (): SuggestInfoDeps => ({
	resolve: vi.fn(async () => [IP]),
	transport: { get: vi.fn(async () => html(PAGE)) },
	gemini: { generate: vi.fn(async () => ({ text: j(DATA), usage: TOK })) },
	usage: {
		reserve: vi.fn(async () => undefined),
		release: vi.fn(async () => {}),
		record: vi.fn(async () => {}),
	},
	models: {
		modelFor: vi.fn(async () => P1),
		limits: vi.fn(async () => ({ ...DEFAULT_LIMITS })),
	},
	now: () => NOW,
});
const run = (d: SuggestInfoDeps, infoUrl = U, expiresFrom?: Date) =>
	generateSuggestedInfo(
		{ userId: UID, infoUrl, ...(expiresFrom ? { expiresFrom } : {}) },
		d,
	);
const err = (p: Promise<unknown>) =>
	p.then(
		() => "",
		(e) => (e instanceof HttpsError ? e.code : "other"),
	);
const c = (f: unknown) => (f as Mock).mock.calls.length;
const counts = (d: SuggestInfoDeps) => {
	const { resolve: r, transport: t, usage: u, gemini: g } = d;
	return [r, t.get, u.reserve, u.release, u.record, g.generate].map(c);
};
const setModel = (d: SuggestInfoDeps, v: ModelPlan | undefined) =>
	vi.mocked(d.models.modelFor).mockResolvedValue(v);
const cost = (model: string) =>
	estimateCost({ model, promptTokens: 1000, candidatesTokens: 500 });

afterEach(() => vi.restoreAllMocks());

describe("suggest-info-ai", () => {
	it("reads only infoUrl via read-page, hides user data, and records cost", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue("no");
		const d = deps();
		const res = await run(d, `${U}/?utm_source=x#top`, END);
		const req = vi.mocked(d.transport.get).mock.calls[0]?.[0];
		const gen = vi.mocked(d.gemini.generate).mock.calls[0]?.[0];
		const sent = j(gen?.parts ?? []);
		const has = (s: string) => sent.includes(s);
		expect([c(fetchSpy), ...counts(d)]).toEqual([0, 1, 1, 1, 0, 1, 1]);
		expect(d.resolve).toHaveBeenCalledWith("example.com");
		expect(req?.url.href).toBe(`${U}/?utm_source=x`);
		expect(req).toMatchObject({
			address: IP,
			headers: { "user-agent": USER_AGENT, "accept-encoding": "identity" },
		});
		expect(gen).toMatchObject({
			model: M1,
			responseSchema: expect.any(Object),
		});
		expect([has(T), has(UID), has("h.test")]).toEqual([true, false, false]);
		expect(res).toEqual({
			infoUrlKey: await infoUrlKey(U),
			infoUrl: U,
			...DATA,
			updatedAt: NOW,
			expiresAt: suggestedInfoExpiresAt(END),
		});
		expect(d.usage.record).toHaveBeenCalledWith({
			userId: UID,
			model: M1,
			...TOK,
			durationMs: expect.any(Number),
			estimatedCostUsd: cost(M1),
		});
	});

	it("blocks unsafe URLs, private DNS and unreadable pages without AI", async () => {
		for (const u of BAD_URLS.split(" ")) {
			const d = deps();
			expect(await err(run(d, u))).toBe("invalid-argument");
			expect(counts(d)).toEqual([0, 0, 0, 0, 0, 0]);
		}
		const priv = deps();
		vi.mocked(priv.resolve).mockResolvedValue([PRIV]);
		expect(await err(run(priv))).toBe("invalid-argument");
		const p = counts(priv);
		expect([p[1], p[4], p[5], p[3]]).toEqual([0, 0, 0, p[2]]);
		const fail = deps();
		vi.mocked(fail.transport.get).mockResolvedValue(html("e", 500));
		expect(await err(run(fail))).toBe("failed-precondition");
		const f = counts(fail);
		expect([f[4], f[5], f[3]]).toEqual([0, 0, f[2]]);
	});

	it("reserves shared aiQuota before AI, never url_ slots, and refuses full/none", async () => {
		const d = deps();
		const res = await run(d);
		expect(d.usage.reserve).toHaveBeenCalledWith(UID, [
			{ window: "hour", key: "h2026122410", cap: 10 },
			{ window: "day", key: "d20261224", cap: 50 },
			{ window: "week", key: "w20261221", cap: 200 },
			{ window: "month", key: "m202612", cap: 600 },
		]);
		const ord = (f: unknown) => (f as Mock).mock.invocationCallOrder[0] ?? 0;
		expect(ord(d.usage.reserve)).toBeLessThan(ord(d.gemini.generate));
		expect(res.expiresAt).toEqual(suggestedInfoExpiresAt(NOW));
		const full = deps();
		vi.mocked(full.usage.reserve).mockResolvedValue("hour");
		expect(await err(run(full))).toBe("resource-exhausted");
		expect(counts(full)).toEqual([0, 0, 1, 0, 0, 0]);
		const none = deps();
		setModel(none, undefined);
		expect(await err(run(none))).toBe("unavailable");
		expect(counts(none)).toEqual([0, 0, 0, 0, 0, 0]);
	});

	it("falls back once on 404, releases on errors, and omits unknown cost", async () => {
		const d = deps();
		setModel(d, P404);
		vi.mocked(d.gemini.generate)
			.mockRejectedValueOnce({ status: 404 })
			.mockResolvedValueOnce({ text: j(DATA), usage: TOK });
		await run(d);
		const r = vi.mocked(d.usage.record).mock.calls[0]?.[0];
		expect(counts(d)).toEqual([1, 1, 1, 0, 1, 2]);
		expect([r?.model, r?.estimatedCostUsd]).toEqual([M2, cost(M2)]);
		const bad = deps();
		setModel(bad, P404);
		vi.mocked(bad.gemini.generate).mockRejectedValue({ status: 503 });
		expect(await err(run(bad))).not.toMatch(/^(|other)$/);
		expect(counts(bad)).toEqual([1, 1, 1, 1, 0, 1]);
		const un = deps();
		setModel(un, { model: "gemini-unpriced", price: PRICE });
		await run(un);
		const rec = vi.mocked(un.usage.record).mock.calls[0]?.[0];
		expect(rec && "estimatedCostUsd" in rec).toBe(false);
	});

	it("rejects malformed or schema-invalid output and releases quota", async () => {
		const over = Array(MAX_SUGGESTED_LINKS + 1).fill({ label: "L", url: U });
		for (const text of [
			"not json",
			j({ links: [{ label: "X", url: "javascript:alert(1)" }], sources: [] }),
			j({ links: [], sources: [], injected: "MARKER_BAD_HU909" }),
			j({ links: over, sources: [] }),
			j({ links: [] }),
		]) {
			const d = deps();
			vi.mocked(d.gemini.generate).mockResolvedValue({ text, usage: TOK });
			expect(await err(run(d))).not.toMatch(/^(|other)$/);
			expect(counts(d)).toEqual([1, 1, 1, 1, 0, 1]);
		}
	});
});
