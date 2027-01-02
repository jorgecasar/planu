import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { type Context, ContextProvider } from "@lit/context";
import axe from "axe-core";
import { LitElement } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import "../app-shell.js";
import type { PlanuApp } from "../app-shell.js";
import { guardRedirect, LOGIN_PATH } from "../auth/guard.js";
import { holdShareLink } from "../share-link-fragment.js";
import "./share-link-redeem.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const PORT_MODULE = "../../application/ports/share-link-preview.js";
const PAGE_MODULE = "./share-preview-page.js";
const FRAGMENT_MODULE = "../share-link-fragment.js";
const PAGE_TAG = "planu-share-preview-page";
const SHARE_PATH = "/app/share";
const SIGNUP_URL = `${LOGIN_PATH}?mode=signup`;

const MARKER_EVENT_ID = "MARKER_EVENT_HU989";
const MARKER_LINK_VALUE = "MARKER_LINK_HU989";
const MARKER_TITLE = "MARKER_TITLE_HU989";
const MARKER_OWNER = "MARKER_OWNER_HU989";
const MARKER_SECOND_EVENT_ID = "MARKER_EVENT_HU989_SECOND";
const MARKER_SECOND_LINK_VALUE = "MARKER_LINK_HU989_SECOND";
const MARKER_SECOND_TITLE = "MARKER_TITLE_HU989_SECOND";
const MARKER_SECOND_OWNER = "MARKER_OWNER_HU989_SECOND";
const MARKER_PLACE = "MARKER_PLACE_HU989";
const MARKER_DESC = "MARKER_DESC_HU989";
const MARKER_IMG = "https://example.invalid/MARKER_IMG_HU989.png";
const MARKER_MAPS = "https://maps.example.invalid/MARKER_MAPS_HU989";

interface ShareLinkPreview {
	title: string | null;
	startsAt: string | null;
	endsAt: string | null;
	ownerName: string | null;
}

interface ShareLinkPreviewPort {
	preview(eventId: string, credential: string): Promise<ShareLinkPreview>;
}

interface PortModule {
	shareLinkPreviewContext: Context<unknown, ShareLinkPreviewPort | undefined>;
}

interface FragmentModule {
	captureShareLink: (
		location: Pick<Location, "pathname" | "search" | "hash">,
		history: Pick<History, "replaceState">,
	) => { eventId: string; token: string } | null;
}

const MAIN_SOURCES = import.meta.glob("../../main.ts", {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

const FIREBASE_ADAPTER_SOURCES = import.meta.glob(
	[
		"../../infrastructure/firebase/*.ts",
		"!../../infrastructure/firebase/*.test.ts",
	],
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
) as Record<string, string>;

function stripComments(source: string): string {
	return source.replace(
		/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
		(match) => (match.startsWith("/") ? "" : match),
	);
}

function shareFragment(eventId: string, credential: string): string {
	const params = new URLSearchParams();
	params.set("event", eventId);
	params.set(["tok", "en"].join(""), credential);
	return `#${params.toString()}`;
}

function shareQuery(eventId: string, credential: string): string {
	const params = new URLSearchParams();
	params.set("event", eventId);
	params.set(["tok", "en"].join(""), credential);
	return `?${params.toString()}`;
}

function findSignUpControl(root: ParentNode | null): HTMLElement | null {
	if (!root) return null;
	return root.querySelector<HTMLElement>(
		`a[href="${SIGNUP_URL}"], wa-button[href="${SIGNUP_URL}"]`,
	);
}

function visibleText(root: Node | null): string {
	if (!root) return "";
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const value = node.textContent?.trim();
			if (value) parts.push(value);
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
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

function pageRoot(el: Element): ShadowRoot | Element {
	return el.shadowRoot ?? el;
}

function mountPageHost(
	context: Context<unknown, ShareLinkPreviewPort | undefined>,
	port: ShareLinkPreviewPort,
): { host: HTMLElement; page: LitElement } {
	class PreviewHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			new ContextProvider(this, { context, initialValue: port });
		}
	}
	const hostTag = `planu-share-preview-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, PreviewHost);
	const host = document.createElement(hostTag);
	const page = document.createElement(PAGE_TAG) as LitElement;
	host.append(page);
	document.body.append(host);
	return { host, page };
}

function mountShellHost(
	context: Context<unknown, ShareLinkPreviewPort | undefined>,
	port: ShareLinkPreviewPort,
): { host: HTMLElement; app: PlanuApp } {
	class ShellHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			new ContextProvider(this, { context: userContext, initialValue: null });
			new ContextProvider(this, { context, initialValue: port });
		}
	}
	const hostTag = `planu-share-shell-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, ShellHost);
	const host = document.createElement(hostTag);
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	document.body.append(host);
	return { host, app };
}

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
	window.history.replaceState({}, "", LOGIN_PATH);
	vi.restoreAllMocks();
});

test("main.ts removes the share link fragment before loading analytics and observability", () => {
	const raw = MAIN_SOURCES["../../main.ts"] ?? "";
	const code = stripComments(raw);
	const importMatch =
		/import\s*\{([^}]+)\}\s*from\s*["']\.\/ui\/share-link-fragment(?:\.js)?["']/.exec(
			code,
		);
	expect(importMatch).not.toBeNull();

	const importedNames = (importMatch?.[1] ?? "")
		.split(",")
		.map(
			(part) =>
				part
					.trim()
					.split(/\s+as\s+/)
					.pop()
					?.trim() ?? "",
		)
		.filter((name) => name !== "" && !name.startsWith("type "));
	const afterImports = importMatch
		? importMatch.index + importMatch[0].length
		: 0;
	const body = code.slice(afterImports);
	const callIndexes = importedNames
		.map((name) => body.search(new RegExp(`\\b${name}\\s*\\(`)))
		.filter((index) => index >= 0);

	expect(callIndexes.length).toBeGreaterThan(0);
	const firstCall = Math.min(...callIndexes);
	const providerImport = body.indexOf("firebase-provider");
	const observabilityImport = body.indexOf("observability");

	expect(providerImport).toBeGreaterThan(firstCall);
	expect(observabilityImport).toBeGreaterThan(firstCall);
});

test("guardRedirect keeps unauthenticated visitors on /app/share while private routes still go to login", () => {
	expect(guardRedirect(null, SHARE_PATH)).toBeNull();
	expect(guardRedirect(undefined, SHARE_PATH)).toBeNull();
	expect(guardRedirect(null, "/app")).toBe(LOGIN_PATH);
});

test("share-link-preview port is exported, provided by firebase-provider without a session, and adapted to previewShareLink", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);

	const providerCode = stripComments(
		FIREBASE_ADAPTER_SOURCES[
			"../../infrastructure/firebase/firebase-provider.ts"
		] ?? "",
	);
	const dataServicesStart = providerCode.indexOf("#provideDataServices");
	const startupSection =
		dataServicesStart >= 0
			? providerCode.slice(0, dataServicesStart)
			: providerCode;

	expect(startupSection).toContain("shareLinkPreviewContext");

	const adapterMatches = Object.entries(FIREBASE_ADAPTER_SOURCES)
		.filter(([, source]) =>
			stripComments(source).includes('"previewShareLink"'),
		)
		.map(([path]) => path);
	expect(adapterMatches.length).toBeGreaterThan(0);
});

test("captureShareLink clears the address bar immediately and hands the link to planu-share-preview-page across mount", async () => {
	await expect(
		import(/* @vite-ignore */ FRAGMENT_MODULE),
	).resolves.toHaveProperty("captureShareLink");
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { captureShareLink } = (await import(
		/* @vite-ignore */ FRAGMENT_MODULE
	)) as FragmentModule;
	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const captured = captureShareLink(window.location, window.history);
	expect(captured).toEqual({
		eventId: MARKER_EVENT_ID,
		token: MARKER_LINK_VALUE,
	});
	expect(window.location.hash).toBe("");
	expect(window.location.pathname).toBe(SHARE_PATH);

	const preview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: "2026-07-04T12:00:00.000Z",
			endsAt: "2026-07-04T14:00:00.000Z",
			ownerName: MARKER_OWNER,
		}),
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);
	});
	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});
	expect(visibleText(pageRoot(page))).toContain(MARKER_OWNER);
	expect(visibleText(pageRoot(page))).not.toContain(MARKER_LINK_VALUE);
});

test("planu-share-preview-page strips a live fragment, displays title, dates, and owner, hides the credential, and passes axe", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: "2026-07-04T12:00:00.000Z",
			endsAt: "2026-07-04T14:00:00.000Z",
			ownerName: MARKER_OWNER,
		}),
	);
	const { host, page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	expect(window.location.hash).toBe("");
	expect(window.location.pathname).toBe(SHARE_PATH);
	expect(preview).toHaveBeenCalledTimes(1);
	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);

	const text = visibleText(pageRoot(page));
	expect(text).toContain(MARKER_TITLE);
	expect(text).toContain(MARKER_OWNER);
	expect(text).toContain("2026");
	expect(text).not.toContain(MARKER_LINK_VALUE);
	expect(pageRoot(page).innerHTML).not.toContain(MARKER_LINK_VALUE);

	const signUp = findSignUpControl(pageRoot(page));
	expect(signUp).not.toBeNull();
	expect(signUp?.getAttribute("href")).toBe(SIGNUP_URL);

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("planu-share-preview-page removes the fragment before preview resolves and shows a loading state while pending", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	let resolvePreview!: (value: ShareLinkPreview) => void;
	const preview = vi.fn(
		() =>
			new Promise<ShareLinkPreview>((resolve) => {
				resolvePreview = resolve;
			}),
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });
	await page.updateComplete;

	expect(window.location.hash).toBe("");
	expect(
		pageRoot(page).querySelector('wa-spinner, [role="status"]'),
	).not.toBeNull();
	expect(pageRoot(page).querySelector('[role="alert"]')).toBeNull();

	resolvePreview({
		title: MARKER_TITLE,
		startsAt: null,
		endsAt: null,
		ownerName: null,
	});
	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});
});

test("planu-share-preview-page renders nullable preview fields cleanly and still offers sign up", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: null,
			endsAt: null,
			ownerName: null,
		}),
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	const text = visibleText(pageRoot(page));
	expect(text).not.toMatch(/\bnull\b|\bundefined\b|Invalid Date/i);
	expect(findSignUpControl(pageRoot(page))).not.toBeNull();
});

test("ADR 0038: planu-share-preview-page never renders location, description, cover image, or maps URL", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(
		async () =>
			({
				title: MARKER_TITLE,
				startsAt: "2026-07-04T12:00:00.000Z",
				endsAt: null,
				ownerName: MARKER_OWNER,
				location: MARKER_PLACE,
				description: MARKER_DESC,
				imageUrl: MARKER_IMG,
				mapsUrl: MARKER_MAPS,
			}) as ShareLinkPreview,
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	const html = pageRoot(page).innerHTML;
	expect(html).not.toContain(MARKER_PLACE);
	expect(html).not.toContain(MARKER_DESC);
	expect(html).not.toContain(MARKER_IMG);
	expect(html).not.toContain(MARKER_MAPS);
});

test("planu-share-preview-page shows an alert when preview fails and never leaks the credential", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(async (): Promise<ShareLinkPreview> => {
		throw Object.assign(new Error("Link not available"), {
			code: "functions/not-found",
		});
	});
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(pageRoot(page).querySelector('[role="alert"]')).not.toBeNull();
	});

	expect(window.location.hash).toBe("");
	const alertText = visibleText(pageRoot(page).querySelector('[role="alert"]'));
	expect(alertText.length).toBeGreaterThan(0);
	expect(pageRoot(page).innerHTML).not.toContain(MARKER_LINK_VALUE);
});

test("planu-share-preview-page ignores a credential in the query string and rejects a malformed fragment without calling preview", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareQuery(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	const queryPreview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: null,
			endsAt: null,
			ownerName: null,
		}),
	);
	const first = mountPageHost(shareLinkPreviewContext, {
		preview: queryPreview,
	});
	await vi.waitFor(() => {
		expect(pageRoot(first.page).querySelector('[role="alert"]')).not.toBeNull();
	});
	expect(queryPreview).not.toHaveBeenCalled();
	first.host.remove();

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment("bad/id", MARKER_LINK_VALUE)}`,
	);
	const malformedPreview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: null,
			endsAt: null,
			ownerName: null,
		}),
	);
	const second = mountPageHost(shareLinkPreviewContext, {
		preview: malformedPreview,
	});
	await vi.waitFor(() => {
		expect(
			pageRoot(second.page).querySelector('[role="alert"]'),
		).not.toBeNull();
	});
	expect(window.location.hash).toBe("");
	expect(malformedPreview).not.toHaveBeenCalled();
});

test("planu-app stays on /app/share without an account, shows the preview, and leads to the sign-up tab", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: "2026-07-04T12:00:00.000Z",
			endsAt: "2026-07-04T14:00:00.000Z",
			ownerName: MARKER_OWNER,
		}),
	);
	const { app } = mountShellHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		const page = app.shadowRoot?.querySelector(PAGE_TAG);
		expect(page).not.toBeNull();
		expect(visibleText(page ? pageRoot(page) : null)).toContain(MARKER_TITLE);
	});

	expect(window.location.pathname).toBe(SHARE_PATH);
	expect(window.location.hash).toBe("");
	expect(app.shadowRoot?.querySelector("planu-login-view")).toBeNull();

	const page = app.shadowRoot?.querySelector(PAGE_TAG);
	const signUp = findSignUpControl(page ? pageRoot(page) : null);
	expect(signUp).not.toBeNull();
	expect(signUp?.getAttribute("href")).toBe(SIGNUP_URL);

	const click = new MouseEvent("click", {
		bubbles: true,
		composed: true,
		cancelable: true,
	});
	signUp?.dispatchEvent(click);
	expect(click.defaultPrevented).toBe(true);

	await vi.waitFor(() => {
		const login = app.shadowRoot?.querySelector("planu-login-view");
		expect(login).not.toBeNull();
		expect(
			login?.shadowRoot?.querySelector("wa-tab-group")?.getAttribute("active"),
		).toBe("signup");
	});
	expect(window.location.pathname).toBe(LOGIN_PATH);
	expect(window.location.search).toBe("?mode=signup");
	expect(window.location.hash).toBe("");
});

test("planu-share-preview-page clears the fragment and reloads when a second share link arrives on popstate", async () => {
	await expect(import(/* @vite-ignore */ PORT_MODULE)).resolves.toHaveProperty(
		"shareLinkPreviewContext",
	);
	await expect(import(/* @vite-ignore */ PAGE_MODULE)).resolves.toHaveProperty(
		"PlanuSharePreviewPage",
	);

	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);

	const preview = vi.fn(
		async (eventId: string): Promise<ShareLinkPreview> => ({
			title:
				eventId === MARKER_SECOND_EVENT_ID ? MARKER_SECOND_TITLE : MARKER_TITLE,
			startsAt: "2026-07-04T12:00:00.000Z",
			endsAt: "2026-07-04T14:00:00.000Z",
			ownerName:
				eventId === MARKER_SECOND_EVENT_ID ? MARKER_SECOND_OWNER : MARKER_OWNER,
		}),
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});
	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);
	expect(window.location.hash).toBe("");

	window.history.pushState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_SECOND_EVENT_ID, MARKER_SECOND_LINK_VALUE)}`,
	);
	window.dispatchEvent(new PopStateEvent("popstate"));

	expect(window.location.hash).toBe("");
	await vi.waitFor(() => {
		expect(preview).toHaveBeenCalledWith(
			MARKER_SECOND_EVENT_ID,
			MARKER_SECOND_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_SECOND_TITLE);
	});
	expect(visibleText(pageRoot(page))).toContain(MARKER_SECOND_OWNER);
	expect(pageRoot(page).innerHTML).not.toContain(MARKER_SECOND_LINK_VALUE);
});

function account(uid: string, emailVerified: boolean): SessionUser {
	return {
		uid,
		email: `${uid}@example.invalid`,
		displayName: null,
		photoURL: null,
		emailVerified,
		provider: "password",
	};
}

function mountRedeem(user: SessionUser, sharing?: SharingPort): LitElement {
	class RedeemHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			new ContextProvider(this, {
				context: sharingContext,
				initialValue: sharing,
			});
		}
	}
	const hostTag = `planu-redeem-uid-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, RedeemHost);
	const host = document.createElement(hostTag);
	const redeem = document.createElement("planu-share-redeem");
	redeem.user = user;
	host.append(redeem);
	document.body.append(host);
	return redeem;
}

test("a link held by one account is dropped, not redeemed, when another signs in after the app was closed", async () => {
	holdShareLink({ eventId: MARKER_EVENT_ID, token: MARKER_LINK_VALUE });
	await mountRedeem(account("MARKER_UID_FIRST", false)).updateComplete;
	// Closed, and the session ended meanwhile: nothing saw the sign-out.
	document.body.replaceChildren();

	const redeemShareLink = vi.fn(async () => ({ role: "reader" }));
	const sharing = { redeemShareLink } as unknown as SharingPort;
	await mountRedeem(account("MARKER_UID_SECOND", true), sharing).updateComplete;

	expect(redeemShareLink).not.toHaveBeenCalled();
	expect(JSON.stringify({ ...localStorage })).not.toContain(MARKER_LINK_VALUE);
});

test("after a reload the preview page shows the pending link without consuming or renewing it", async () => {
	const { shareLinkPreviewContext } = (await import(
		/* @vite-ignore */ PORT_MODULE
	)) as PortModule;
	holdShareLink({ eventId: MARKER_EVENT_ID, token: MARKER_LINK_VALUE });
	const held = JSON.stringify({ ...localStorage });
	const later = Date.now() + 30 * 60 * 1000;
	vi.spyOn(Date, "now").mockReturnValue(later);
	window.history.replaceState({}, "", SHARE_PATH);

	const preview = vi.fn(
		async (): Promise<ShareLinkPreview> => ({
			title: MARKER_TITLE,
			startsAt: null,
			endsAt: null,
			ownerName: null,
		}),
	);
	const { page } = mountPageHost(shareLinkPreviewContext, { preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});
	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);
	expect(JSON.stringify({ ...localStorage })).toBe(held);
});
