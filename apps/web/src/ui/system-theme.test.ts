import { describe, expect, test } from "vitest";
import appHtml from "../../app.html?raw";

interface FakeMediaQueryList {
	readonly matches: boolean;
	readonly media: string;
	addEventListener: (
		type: string,
		listener: EventListenerOrEventListenerObject | null,
	) => void;
	removeEventListener: (
		type: string,
		listener: EventListenerOrEventListenerObject | null,
	) => void;
}

function createFakeMatchMedia(initialDark: boolean) {
	let matches = initialDark;
	const queries: string[] = [];
	const listeners = new Set<EventListenerOrEventListenerObject>();

	const matchMedia = (query: string): FakeMediaQueryList => {
		queries.push(query);
		return {
			get matches() {
				return matches;
			},
			media: query,
			addEventListener(type, listener) {
				if (type === "change" && listener) {
					listeners.add(listener);
				}
			},
			removeEventListener(type, listener) {
				if (type === "change" && listener) {
					listeners.delete(listener);
				}
			},
		};
	};

	const setDark = (next: boolean) => {
		matches = next;
		const event = {
			type: "change",
			matches: next,
			media: "(prefers-color-scheme: dark)",
		} as unknown as Event;
		for (const listener of listeners) {
			if (typeof listener === "function") {
				listener(event);
			} else {
				listener.handleEvent(event);
			}
		}
	};

	return { matchMedia, setDark, queries };
}

function loadThemeScriptModule(): Promise<{ default: string }> {
	const path = "../../public/theme.js?raw";
	return import(/* @vite-ignore */ path) as Promise<{ default: string }>;
}

function runThemeScript(
	source: string,
	initialClasses: readonly string[],
	initialDark: boolean,
) {
	const documentElement = document.createElement("html");
	documentElement.classList.add(...initialClasses);
	const fakeDocument = { documentElement };
	const media = createFakeMatchMedia(initialDark);
	const fakeWindow = { document: fakeDocument, matchMedia: media.matchMedia };
	const runner = new Function("document", "matchMedia", "window", source) as (
		doc: typeof fakeDocument,
		mm: typeof media.matchMedia,
		win: typeof fakeWindow,
	) => void;
	runner(fakeDocument, media.matchMedia, fakeWindow);
	return {
		documentElement,
		setDark: media.setDark,
		queries: media.queries,
	};
}

describe("system theme script", () => {
	test("applies wa-dark at load when system prefers dark and preserves other classes", async () => {
		const mod = loadThemeScriptModule();
		await expect(mod).resolves.toHaveProperty("default");
		const { default: source } = await mod;

		const { documentElement, queries } = runThemeScript(
			source,
			["wa-theme-planu", "wa-palette-default", "wa-light", "MARKER_KEEP_CLASS"],
			true,
		);

		expect(queries).toContain("(prefers-color-scheme: dark)");
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);
		expect(documentElement.classList.contains("wa-theme-planu")).toBe(true);
		expect(documentElement.classList.contains("wa-palette-default")).toBe(true);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);
	});

	test("applies wa-light at load when system prefers light and preserves other classes", async () => {
		const mod = loadThemeScriptModule();
		await expect(mod).resolves.toHaveProperty("default");
		const { default: source } = await mod;

		const { documentElement } = runThemeScript(
			source,
			["wa-theme-planu", "wa-palette-default", "wa-dark", "MARKER_KEEP_CLASS"],
			false,
		);

		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
		expect(documentElement.classList.contains("wa-theme-planu")).toBe(true);
		expect(documentElement.classList.contains("wa-palette-default")).toBe(true);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);
	});

	test("switches from light to dark and back without reload when system preference changes", async () => {
		const mod = loadThemeScriptModule();
		await expect(mod).resolves.toHaveProperty("default");
		const { default: source } = await mod;

		const { documentElement, setDark } = runThemeScript(
			source,
			["wa-theme-planu", "wa-palette-default", "wa-light", "MARKER_KEEP_CLASS"],
			false,
		);

		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);

		setDark(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);
		expect(documentElement.classList.contains("wa-theme-planu")).toBe(true);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);

		setDark(false);
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
		expect(documentElement.classList.contains("wa-theme-planu")).toBe(true);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);
	});
});

describe("app.html theme bootstrap", () => {
	test("loads /theme.js as a blocking classic script in head before first paint", () => {
		const doc = new DOMParser().parseFromString(appHtml, "text/html");
		const script = doc.head.querySelector('script[src="/theme.js"]');

		expect(script).not.toBeNull();
		expect(script?.getAttribute("type")).toBeNull();
		expect(script?.hasAttribute("defer")).toBe(false);
		expect(script?.hasAttribute("async")).toBe(false);
	});
});
