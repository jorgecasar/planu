import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	suggestedInfoContext as infoCtx,
	type SuggestedInfoPort,
} from "../../application/ports/suggested-info.js";
import type { StoredEvent } from "../../domain/event.js";
import type { SuggestedInfo } from "../../domain/suggested-info.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

const INFO = "https://ex.test/e";
const LINK = "https://ex.test/t";
const SRC = "http://ex.test/s";
const BASE = new Set(["edit", "share", "ics", "google", "leave", "delete"]);
const CACHED: SuggestedInfo = {
	infoUrlKey: "a".repeat(64),
	infoUrl: INFO,
	links: [{ label: "MARKER_LINK", url: LINK }],
	sources: [{ title: "MARKER_SRC", url: SRC }],
	updatedAt: new Date(Date.now() - 1000),
	expiresAt: new Date(Date.now() + 86_400_000),
};
const EVENT = {
	id: "e1",
	title: "Festival",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: true,
	infoUrl: INFO,
	tags: [],
} as StoredEvent;
const userOf = (claims?: Record<string, unknown>) =>
	({
		uid: "u1",
		emailVerified: true,
		...(claims ? { getIdTokenResult: async () => ({ claims }) } : {}),
	}) as SessionUser;
const PREMIUM = userOf({ premium: true });
const portOf = (
	read: SuggestedInfoPort["readCached"] = vi.fn(async () => null),
	gen: SuggestedInfoPort["requestGeneration"] = vi.fn(async () => {}),
) => ({ readCached: read, requestGeneration: gen });
const wait = <T>(f: () => T) =>
	vi.waitFor(() => {
		const v = f();
		if (!v) throw new Error("pending");
		return v;
	});
afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});
async function mount(port: SuggestedInfoPort, ev = EVENT, user = userOf({})) {
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: user });
	new ContextProvider(host, { context: infoCtx, initialValue: port });
	const el = document.createElement("planu-event-page");
	el.event = ev;
	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return el;
}
function deepAll(el: PlanuEventPage, sel: string): HTMLElement[] {
	const out: HTMLElement[] = [];
	const walk = (root: ParentNode | null) => {
		if (!root) return;
		for (const n of root.querySelectorAll<HTMLElement>(sel))
			if (!n.closest("wa-dialog")) out.push(n);
		for (const c of root.querySelectorAll("*"))
			if (c.tagName.startsWith("PLANU-") && c.tagName !== "PLANU-SHARE-DIALOG")
				walk(c.shadowRoot);
	};
	walk(el.shadowRoot);
	return out;
}
const link = (el: PlanuEventPage, u: string) =>
	deepAll(el, `a[href="${u}"]`)[0] ?? null;
const genBtn = (el: PlanuEventPage) =>
	deepAll(el, "wa-button, button").find(
		// The «⋯» menu's trigger (HU-1227) is not the generate button either.
		(b) =>
			b.slot !== "trigger" && !BASE.has(b.getAttribute("data-action") ?? ""),
	) ?? null;
const text = (el: PlanuEventPage, sel: string) =>
	deepAll(el, sel)
		.map((n) => n.textContent?.trim() ?? "")
		.find(Boolean) ?? "";
const heading = (el: PlanuEventPage) =>
	text(el, "h3, h4") ||
	deepAll(el, "section[aria-label]")[0]?.getAttribute("aria-label")?.trim() ||
	"";
const isBusy = (el: PlanuEventPage, status = false) => {
	const b = genBtn(el) as (HTMLElement & Record<string, unknown>) | null;
	return (
		deepAll(el, 'wa-spinner, [aria-busy="true"]').length > 0 ||
		(status && Boolean(text(el, '[role="status"]'))) ||
		Boolean(b?.["disabled"] || b?.["loading"] || b?.hasAttribute("loading"))
	);
};

test("public event with infoUrl renders cached info and sources, safe http(s) links, axe clean, no button for non-premium", async () => {
	const port = portOf(vi.fn(async () => CACHED));
	const el = await mount(port);
	await vi.waitFor(() => expect(link(el, LINK)).not.toBeNull());
	const anchors = [link(el, LINK), link(el, SRC)];
	const okRel = anchors.every((a) =>
		/(?=.*\bnoopener\b)(?=.*\bnoreferrer\b)/.test(a?.getAttribute("rel") ?? ""),
	);
	expect(port.readCached).toHaveBeenCalledExactlyOnceWith(INFO);
	expect(port.requestGeneration).not.toHaveBeenCalled();
	const labels = anchors.map((a) => a?.textContent?.trim());
	expect(labels).toEqual(["MARKER_LINK", "MARKER_SRC"]);
	expect([okRel, Boolean(heading(el)), genBtn(el)]).toEqual([true, true, null]);
	const res = await axe.run(el, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect([res.violations, res.passes.length > 0]).toEqual([[], true]);
	const bad = {
		...CACHED,
		links: [{ label: "MARKER_JS", url: "javascript:alert(1)" }],
		sources: [{ title: "MARKER_D", url: "data:text/html,x" }],
	};
	const el2 = await mount(portOf(vi.fn(async () => bad)));
	await new Promise((r) => setTimeout(r, 20));
	// The top bar's way back (HU-1227) is the app's own route, not an outside link.
	const hrefs = deepAll(el2, "a")
		.map((a) => a.getAttribute("href") ?? "")
		.filter((h) => h !== "/app");
	expect(hrefs.every((h) => /^https?:\/\//i.test(h))).toBe(true);
});

test("private events, missing infoUrl, and non-premium accounts never show the generate button", async () => {
	const port = portOf();
	const priv = await mount(port, { ...EVENT, isPublic: false }, PREMIUM);
	const noUrl = await mount(port, { ...EVENT, infoUrl: undefined }, PREMIUM);
	await new Promise((r) => setTimeout(r, 20));
	expect(port.readCached).not.toHaveBeenCalled();
	expect([genBtn(priv), genBtn(noUrl)]).toEqual([null, null]);
	const plain = await mount(port, EVENT, userOf());
	const bad = await mount(port, EVENT, userOf({ premium: "true" }));
	await vi.waitFor(() => expect(port.readCached).toHaveBeenCalledTimes(2));
	await new Promise((r) => setTimeout(r, 20));
	expect([genBtn(plain), genBtn(bad)]).toEqual([null, null]);
	expect(port.requestGeneration).not.toHaveBeenCalled();
});

test("premium account sees loading states, generates by keyboard without double-submit, and displays refreshed cache", async () => {
	const defer = <T>() => {
		let r!: (v: T) => void;
		const p = new Promise<T>((x) => {
			r = x;
		});
		return [p, r] as const;
	};
	const [pRead, resRead] = defer<SuggestedInfo | null>();
	const [pGen, resGen] = defer<void>();
	const read = vi
		.fn<SuggestedInfoPort["readCached"]>()
		.mockReturnValueOnce(pRead)
		.mockResolvedValue(CACHED);
	const gen = vi.fn(() => pGen);
	const el = await mount(portOf(read, gen), EVENT, PREMIUM);
	await vi.waitFor(() => expect(isBusy(el, true)).toBe(true));
	resRead(null);
	const btn = await wait(() => genBtn(el));
	expect(gen).not.toHaveBeenCalled();
	btn.focus();
	await userEvent.keyboard("{Enter}");
	await vi.waitFor(() => expect(gen).toHaveBeenCalledExactlyOnceWith("e1"));
	expect(isBusy(el, true)).toBe(true);
	btn.click();
	expect(gen).toHaveBeenCalledTimes(1);
	resGen();
	await vi.waitFor(() => expect(link(el, LINK)).not.toBeNull());
	expect(read).toHaveBeenCalledTimes(2);
	expect([Boolean(link(el, SRC)), isBusy(el)]).toEqual([true, false]);
});

test("read and generation errors show role=alert, allow retry, and translate to Spanish", async () => {
	const fail = await mount(portOf(() => Promise.reject(new Error("down"))));
	await vi.waitFor(() => expect(text(fail, '[role="alert"]')).not.toBe(""));
	const run = async () => {
		const gen = vi
			.fn<SuggestedInfoPort["requestGeneration"]>()
			.mockRejectedValueOnce(new Error("service"))
			.mockResolvedValueOnce();
		const read = vi
			.fn<SuggestedInfoPort["readCached"]>()
			.mockResolvedValueOnce(null)
			.mockResolvedValue(CACHED);
		const el = await mount(portOf(read, gen), EVENT, PREMIUM);
		const btn = await wait(() => genBtn(el));
		const b = btn.textContent?.trim() ?? "";
		btn.click();
		const a = await wait(() => text(el, '[role="alert"]'));
		const busy = isBusy(el);
		btn.click();
		await wait(() => link(el, LINK));
		const h = heading(el);
		document.body.replaceChildren();
		return { b, a, h, busy, calls: gen.mock.calls.length };
	};
	const en = await run();
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es"]);
	await initLocale();
	const es = await run();
	expect([en.busy, en.calls]).toEqual([false, 2]);
	expect(Boolean(en.h && en.b && en.a)).toBe(true);
	const diff = [es.h !== en.h, es.b !== en.b, es.a !== en.a];
	expect(diff).toEqual([true, true, true]);
});
