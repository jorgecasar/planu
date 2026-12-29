import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./share-preview-page.js";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { LitElement } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type ShareLinkPreview,
	type ShareLinkPreviewPort,
	shareLinkPreviewContext,
} from "../../application/ports/share-link-preview.js";
import { initLocale } from "../../i18n/localization.js";
import { LOGIN_PATH, SHARE_PATH } from "../auth/guard.js";
import {
	captureShareLink,
	takeLinkToRedeem,
	takeShareLink,
} from "../share-link-fragment.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const PAGE_TAG = "planu-share-preview-page";
const MARKER_EVENT_ID = "MARKER_EVENT_HU1194";
const MARKER_LINK_VALUE = "MARKER_LINK_HU1194";
const MARKER_TITLE = "MARKER_TITLE_HU1194";
const MARKER_OWNER = "MARKER_OWNER_HU1194";

const HELP_EN =
	"To open these links in the app, allow it in your device's settings for planu.";
const HELP_ES =
	"Para abrir estos enlaces en la aplicación, actívalo en los ajustes de planu de tu dispositivo.";

const DATED_PREVIEW: ShareLinkPreview = {
	title: MARKER_TITLE,
	startsAt: "2026-07-04T12:00:00.000Z",
	endsAt: "2026-07-04T14:00:00.000Z",
	ownerName: MARKER_OWNER,
};

const originalMatchMedia = window.matchMedia.bind(window);

function shareFragment(eventId: string, credential: string): string {
	const params = new URLSearchParams();
	params.set("event", eventId);
	params.set(["tok", "en"].join(""), credential);
	return `#${params.toString()}`;
}

function stubStandalone({
	displayMode = false,
	iosStandalone = false,
}: {
	displayMode?: boolean;
	iosStandalone?: boolean;
}): void {
	vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
		if (query === "(display-mode: standalone)") {
			return {
				matches: displayMode,
				media: query,
				onchange: null,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
				dispatchEvent: () => false,
			} as MediaQueryList;
		}
		return originalMatchMedia(query);
	});
	Object.defineProperty(navigator, "standalone", {
		value: iosStandalone,
		configurable: true,
	});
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

function mountPreviewPage(port: ShareLinkPreviewPort): {
	host: HTMLElement;
	page: LitElement;
} {
	class PreviewHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			new ContextProvider(this, { context: userContext, initialValue: null });
			new ContextProvider(this, {
				context: shareLinkPreviewContext,
				initialValue: port,
			});
		}
	}
	const hostTag = `planu-share-open-in-app-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, PreviewHost);
	const host = document.createElement(hostTag);
	const page = document.createElement(PAGE_TAG) as LitElement;
	host.append(page);
	document.body.append(host);
	return { host, page };
}

afterEach(() => {
	document.body.replaceChildren();
	window.history.replaceState({}, "", LOGIN_PATH);
	takeShareLink();
	takeLinkToRedeem();
	delete (navigator as { standalone?: boolean }).standalone;
	vi.restoreAllMocks();
});

test('manifest.webmanifest declares launch_handler with client_mode "navigate-existing" and keeps /app/share in scope', async () => {
	const response = await fetch("/manifest.webmanifest");
	expect(response.ok).toBe(true);
	const manifest = (await response.json()) as {
		scope?: string;
		launch_handler?: { client_mode?: string | string[] };
	};
	expect(manifest.launch_handler?.client_mode).toBe("navigate-existing");
	expect(manifest.scope).toBe("/app");
	expect(SHARE_PATH.startsWith(`${manifest.scope ?? ""}/`)).toBe(true);
});

test("planu-share-preview-page shows the open-in-app help when not running as an installed app, and passes axe", async () => {
	stubStandalone({ displayMode: false, iosStandalone: false });
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const preview = vi.fn(async () => DATED_PREVIEW);
	const { host, page } = mountPreviewPage({ preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	expect(window.location.hash).toBe("");
	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);

	const text = visibleText(pageRoot(page));
	expect(text).toContain(HELP_EN);
	expect(text).not.toMatch(/\bevent\b/i);

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("planu-share-preview-page hides the open-in-app help when running in display-mode standalone", async () => {
	stubStandalone({ displayMode: true, iosStandalone: false });
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const preview = vi.fn(async () => DATED_PREVIEW);
	const { page } = mountPreviewPage({ preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);
	expect(visibleText(pageRoot(page))).not.toContain(HELP_EN);
});

test("planu-share-preview-page hides the open-in-app help when running as an installed iOS web app", async () => {
	stubStandalone({ displayMode: false, iosStandalone: true });
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const preview = vi.fn(async () => DATED_PREVIEW);
	const { page } = mountPreviewPage({ preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	expect(preview).toHaveBeenCalledWith(MARKER_EVENT_ID, MARKER_LINK_VALUE);
	expect(visibleText(pageRoot(page))).not.toContain(HELP_EN);
});

test("Spanish locale renders the open-in-app help in Spanish when not running as an installed app", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	stubStandalone({ displayMode: false, iosStandalone: false });
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const preview = vi.fn(async () => DATED_PREVIEW);
	const { page } = mountPreviewPage({ preview });

	await vi.waitFor(() => {
		expect(visibleText(pageRoot(page))).toContain(MARKER_TITLE);
	});

	expect(visibleText(pageRoot(page))).toContain(HELP_ES);
});
