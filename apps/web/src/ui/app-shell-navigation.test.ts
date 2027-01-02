import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/theme-planu.css";
import "./app-shell.js";
import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../application/ports/sharing.js";
import { createConsentStore } from "../domain/consent.js";
import type { PlanuApp } from "./app-shell.js";
import type { PlanuConsentBanner } from "./consent/consent-banner.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const verifiedUser: SessionUser = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const adminUser = {
	...verifiedUser,
	getIdTokenResult: async () => ({ claims: { admin: true } }),
} as SessionUser;

const plainUser = {
	...verifiedUser,
	getIdTokenResult: async () => ({ claims: { premium: true } }),
} as SessionUser;

const receivedInvite = (id: string) =>
	({
		id,
		eventId: `event-${id}`,
		eventTitle: id,
		inviteeUid: "u1",
		invitedByName: "Bea",
		role: "viewer",
	}) as ReceivedInvite;

function fakeSharing() {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			return () => {};
		},
	);
	return {
		port: { watchReceivedInvites } as unknown as SharingPort,
		watchReceivedInvites,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

function memoryStorage() {
	const data = new Map<string, string>();
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		removeItem: (k: string) => void data.delete(k),
	};
}

const hosts: HTMLElement[] = [];

afterEach(async () => {
	for (const host of hosts.splice(0)) host.remove();
	window.scrollTo(0, 0);
	await page.viewport(1280, 800);
});

async function mountApp(
	path: string,
	user: SessionUser | null,
	sharing: SharingPort = fakeSharing().port,
) {
	window.history.pushState({}, "", path);
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: user });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);
	hosts.push(host);
	const el = document.createElement("planu-app") as PlanuApp;
	host.append(el);
	await el.updateComplete;
	return el;
}

/** Finds the visible primary navigation landmark containing the app section links. */
function visiblePrimaryNav(el: PlanuApp): HTMLElement | null {
	const navs = [...(el.shadowRoot?.querySelectorAll<HTMLElement>("nav") ?? [])];
	return (
		navs.find((nav) => {
			if (!nav.querySelector('a[href="/app/profile"]')) return false;
			const style = getComputedStyle(nav);
			const rect = nav.getBoundingClientRect();
			return (
				style.display !== "none" &&
				style.visibility !== "hidden" &&
				rect.height > 0 &&
				rect.width > 0
			);
		}) ?? null
	);
}

/** Visible text inside `root`, skipping `<style>`, `aria-hidden="true"` and `.wa-visually-hidden`. */
function visibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (
			el.tagName === "STYLE" ||
			el.getAttribute("aria-hidden") === "true" ||
			el.classList.contains("wa-visually-hidden")
		) {
			return;
		}
		const style = getComputedStyle(el);
		if (style.display === "none" || style.visibility === "hidden") return;
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Collects CSS text from adopted stylesheets and inline styles within `root` and nested shadow roots. */
function collectCssText(root: ShadowRoot): string {
	const chunks: string[] = [];
	const visit = (sr: ShadowRoot): void => {
		for (const sheet of sr.adoptedStyleSheets) {
			for (const rule of sheet.cssRules) chunks.push(rule.cssText);
		}
		for (const style of sr.querySelectorAll("style")) {
			chunks.push(style.textContent ?? "");
		}
		for (const child of sr.querySelectorAll("*")) {
			if (child.shadowRoot) visit(child.shadowRoot);
		}
	};
	visit(root);
	return chunks.join("\n");
}

function navLinks(nav: HTMLElement): HTMLAnchorElement[] {
	return [...nav.querySelectorAll<HTMLAnchorElement>("a[href]")];
}

async function waitUntil<T>(
	probe: () => T | null | undefined,
	timeoutMs = 200,
): Promise<T | null> {
	const deadline = Date.now() + timeoutMs;
	let value = probe();
	while (!value && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		value = probe();
	}
	return value ?? null;
}

test("on narrow screens a signed-in user sees a bottom bar with Plans, Inbox and My account text labels and no hamburger menu", async () => {
	await page.viewport(390, 844);
	const el = await mountApp("/app", plainUser);

	expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	const links = navLinks(nav);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/app",
		"/app/inbox",
		"/app/profile",
	]);
	expect(links.map((a) => visibleText(a))).toEqual([
		"Plans",
		"Inbox",
		"My account",
	]);

	// Positioned at the bottom of the mobile viewport.
	const navRect = nav.getBoundingClientRect();
	expect(navRect.top).toBeGreaterThan(window.innerHeight / 2);
	expect(navRect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);

	// Touch targets >= 44px on every nav link.
	for (const link of links) {
		const rect = link.getBoundingClientRect();
		expect(rect.width).toBeGreaterThanOrEqual(44);
		expect(rect.height).toBeGreaterThanOrEqual(44);
	}

	// Safe-area padding declared in the shell / navigation styles.
	expect(collectCssText(el.shadowRoot as ShadowRoot)).toContain(
		"safe-area-inset-bottom",
	);
});

test("on wide screens the same three links sit in the top header with no hamburger menu", async () => {
	await page.viewport(1280, 800);
	const el = await mountApp("/app", plainUser);

	expect(el.shadowRoot?.querySelector("header wa-dropdown")).toBeNull();

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	const header = el.shadowRoot?.querySelector("header");
	expect(header).not.toBeNull();
	const headerRect = (header as HTMLElement).getBoundingClientRect();
	const navRect = nav.getBoundingClientRect();

	expect(navRect.top).toBeGreaterThanOrEqual(headerRect.top - 2);
	expect(navRect.bottom).toBeLessThanOrEqual(headerRect.bottom + 2);

	const links = navLinks(nav);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/app",
		"/app/inbox",
		"/app/profile",
	]);
	expect(links.map((a) => visibleText(a))).toEqual([
		"Plans",
		"Inbox",
		"My account",
	]);
	for (const link of links) {
		const rect = link.getBoundingClientRect();
		expect(rect.width).toBeGreaterThanOrEqual(44);
		expect(rect.height).toBeGreaterThanOrEqual(44);
	}
});

test("the current section is marked with aria-current='page' and updates as the user navigates", async () => {
	await page.viewport(390, 844);
	const el = await mountApp("/app", plainUser);

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	const plans = nav.querySelector<HTMLAnchorElement>('a[href="/app"]');
	const inbox = nav.querySelector<HTMLAnchorElement>('a[href="/app/inbox"]');
	const account = nav.querySelector<HTMLAnchorElement>(
		'a[href="/app/profile"]',
	);

	expect(plans?.getAttribute("aria-current")).toBe("page");
	expect(inbox?.getAttribute("aria-current")).toBeNull();
	expect(account?.getAttribute("aria-current")).toBeNull();

	inbox?.click();
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/inbox");
		expect(el.shadowRoot?.querySelector("planu-inbox-page")).not.toBeNull();
	});
	expect(plans?.getAttribute("aria-current")).toBeNull();
	expect(inbox?.getAttribute("aria-current")).toBe("page");
	expect(account?.getAttribute("aria-current")).toBeNull();

	account?.click();
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe("/app/profile");
		expect(el.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();
	});
	expect(plans?.getAttribute("aria-current")).toBeNull();
	expect(inbox?.getAttribute("aria-current")).toBeNull();
	expect(account?.getAttribute("aria-current")).toBe("page");
});

test("the Inbox link displays the pending count when there are pending invitations", async () => {
	await page.viewport(390, 844);
	const sharing = fakeSharing();
	const el = await mountApp("/app", plainUser, sharing.port);

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	await vi.waitFor(() =>
		expect(sharing.watchReceivedInvites).toHaveBeenCalledWith(
			"u1",
			expect.any(Function),
		),
	);

	const inbox = nav.querySelector<HTMLAnchorElement>('a[href="/app/inbox"]');
	expect(inbox).not.toBeNull();

	sharing.push([receivedInvite("a"), receivedInvite("b")]);
	await vi.waitFor(() => {
		expect(inbox?.querySelector(".count")?.textContent?.trim()).toBe("2");
	});

	sharing.push([]);
	await vi.waitFor(() => {
		expect(inbox?.querySelector(".count")).toBeNull();
	});
});

test("the New plan button is always reachable across sections on both mobile and desktop", async () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 800],
	] as const) {
		await page.viewport(width, height);
		for (const path of ["/app", "/app/inbox", "/app/profile"]) {
			const el = await mountApp(path, plainUser);
			try {
				const link = await waitUntil(
					() =>
						el.shadowRoot?.querySelector<HTMLAnchorElement>(
							'planu-new-plan-link a[href="/app/events/new"]',
						),
					1000,
				);
				expect(link).not.toBeNull();
				if (!link) return;

				const rect = link.getBoundingClientRect();
				expect(rect.width).toBeGreaterThanOrEqual(44);
				expect(rect.height).toBeGreaterThanOrEqual(44);
				expect(rect.top).toBeGreaterThanOrEqual(0);
				expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
				expect(rect.left).toBeGreaterThanOrEqual(0);
				expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
				expect(link.textContent?.trim()).toContain("New plan");
			} finally {
				el.parentElement?.remove();
			}
		}
	}
});

test("on mobile, main content at the bottom is not hidden behind the bottom bar", async () => {
	await page.viewport(390, 844);
	const el = await mountApp("/app/profile", plainUser);

	const banner = el.shadowRoot?.querySelector(
		"planu-consent-banner",
	) as PlanuConsentBanner | null;
	if (banner) {
		const store = createConsentStore(memoryStorage());
		store.set("denied");
		banner.consent = store;
		await banner.updateComplete;
	}

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	const main = el.shadowRoot?.querySelector("main") as HTMLElement;
	const spacer = document.createElement("div");
	spacer.style.height = "1600px";
	const sentinel = document.createElement("div");
	sentinel.textContent = "MARKER_BOTTOM_CONTENT";
	sentinel.style.height = "40px";
	main.append(spacer, sentinel);

	window.scrollTo(0, document.documentElement.scrollHeight);
	await new Promise((resolve) => requestAnimationFrame(resolve));

	const navRect = nav.getBoundingClientRect();
	const sentinelRect = sentinel.getBoundingClientRect();

	expect(navRect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
	expect(sentinelRect.bottom).toBeLessThanOrEqual(navRect.top + 1);
});

test("on mobile, the consent banner sits above the bottom bar and hides neither the bar nor scrolled content", async () => {
	await page.viewport(390, 844);
	const el = await mountApp("/app/profile", plainUser);

	const banner = el.shadowRoot?.querySelector(
		"planu-consent-banner",
	) as PlanuConsentBanner | null;
	expect(banner).not.toBeNull();
	if (banner) {
		banner.consent = createConsentStore(memoryStorage());
		await banner.updateComplete;
	}

	const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
	expect(nav).not.toBeNull();
	if (!nav) return;

	const section = banner?.shadowRoot?.querySelector("section");
	expect(section).not.toBeNull();

	const main = el.shadowRoot?.querySelector("main") as HTMLElement;
	const spacer = document.createElement("div");
	spacer.style.height = "1600px";
	const sentinel = document.createElement("div");
	sentinel.textContent = "MARKER_BOTTOM_WITH_BANNER";
	sentinel.style.height = "40px";
	main.append(spacer, sentinel);

	window.scrollTo(0, 0);
	await new Promise((resolve) => requestAnimationFrame(resolve));

	const navRectTop = nav.getBoundingClientRect();
	const bannerRectTop = (section as HTMLElement).getBoundingClientRect();
	expect(bannerRectTop.height).toBeGreaterThan(0);
	expect(bannerRectTop.top).toBeGreaterThanOrEqual(0);
	expect(bannerRectTop.bottom).toBeLessThanOrEqual(navRectTop.top + 1);

	window.scrollTo(0, document.documentElement.scrollHeight);
	await new Promise((resolve) => requestAnimationFrame(resolve));

	const bannerRectBottom = (section as HTMLElement).getBoundingClientRect();
	const sentinelRect = sentinel.getBoundingClientRect();
	expect(sentinelRect.bottom).toBeLessThanOrEqual(bannerRectBottom.top + 1);
});

test("items removed from the hamburger menu are available on My account: Notifications, Admin (for admins), Sign out and legal links", async () => {
	const el = await mountApp("/app/profile", adminUser);

	const profile = await waitUntil(
		() => el.shadowRoot?.querySelector("planu-profile-view"),
		1000,
	);
	expect(profile).not.toBeNull();
	if (!profile) return;

	const notifications = await waitUntil(
		() =>
			profile.shadowRoot?.querySelector<HTMLElement>(
				'[href="/app/settings/notifications"]',
			),
		200,
	);
	expect(notifications).not.toBeNull();
	expect(notifications?.textContent?.trim()).toBe("Notifications");

	const admin = await waitUntil(
		() => profile.shadowRoot?.querySelector<HTMLElement>('[href="/app/admin"]'),
		300,
	);
	expect(admin).not.toBeNull();
	expect(admin?.textContent?.trim()).toBe("Admin");

	const buttons = [
		...(profile.shadowRoot?.querySelectorAll("wa-button") ?? []),
	];
	expect(buttons.some((b) => b.textContent?.trim() === "Sign out")).toBe(true);
	expect(
		profile.shadowRoot?.querySelector('a[href$="/privacy.html"]'),
	).not.toBeNull();
	expect(
		profile.shadowRoot?.querySelector('a[href$="/terms.html"]'),
	).not.toBeNull();
});

test("signed out, neither the bottom bar nor header navigation is rendered", async () => {
	await page.viewport(390, 844);
	const el = await mountApp("/app/login", null);

	expect(el.shadowRoot?.querySelector("header")).toBeNull();
	expect(visiblePrimaryNav(el)).toBeNull();
});

test("the navigation passes axe on both mobile and desktop", async () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 800],
	] as const) {
		await page.viewport(width, height);
		const el = await mountApp("/app", plainUser);
		try {
			const nav = await waitUntil(() => visiblePrimaryNav(el), 200);
			expect(nav).not.toBeNull();
			if (!nav) return;

			const { violations } = await axe.run(nav, {
				runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
			});
			expect(violations.map(({ id }) => id)).toEqual([]);
		} finally {
			el.parentElement?.remove();
		}
	}
});

test("dispatches planu-navigated on user-initiated navigation and back/forward, not on startup redirects", async () => {
	const paths: string[] = [];
	const onNavigated = () => {
		paths.push(window.location.pathname);
	};
	window.addEventListener("planu-navigated", onNavigated);
	try {
		// Automatic redirect at start (/app -> /app/login when signed out): no event.
		const anon = await mountApp("/app", null);
		await vi.waitFor(() => expect(window.location.pathname).toBe("/app/login"));
		await anon.updateComplete;
		expect(paths).toEqual([]);
		anon.parentElement?.remove();

		// Signed-in app starts on /app: no startup event.
		const el = await mountApp("/app", plainUser);
		await vi.waitFor(() =>
			expect(el.shadowRoot?.querySelector("planu-events-view")).not.toBeNull(),
		);
		expect(paths).toEqual([]);

		// User-initiated navigation via planu-navigate dispatches once destination is set.
		el.shadowRoot?.querySelector("main")?.dispatchEvent(
			new CustomEvent("planu-navigate", {
				detail: { path: "/app/profile" },
				bubbles: true,
				composed: true,
			}),
		);
		await vi.waitFor(() => expect(paths).toEqual(["/app/profile"]));
		expect(el.shadowRoot?.querySelector("planu-profile-view")).not.toBeNull();

		// Browser back navigation dispatches once back at /app.
		window.history.back();
		await vi.waitFor(() => expect(paths).toEqual(["/app/profile", "/app"]));
	} finally {
		window.removeEventListener("planu-navigated", onNavigated);
	}
});
