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
	return import(/* @vite-ignore */ path).catch(() => ({})) as Promise<{
		default: string;
	}>;
}

interface FakeStorage {
	getItem(key: string): string | null;
}

function createFakeStorage(initial?: string): FakeStorage {
	const data = new Map<string, string>();
	if (initial !== undefined) data.set("planu-theme", initial);
	return {
		getItem: (key) => data.get(key) ?? null,
	};
}

function runThemeScript(
	source: string,
	initialClasses: readonly string[],
	initialDark: boolean,
	options?: { storage?: FakeStorage },
) {
	const documentElement = document.createElement("html");
	documentElement.classList.add(...initialClasses);
	const fakeDocument = { documentElement };
	const media = createFakeMatchMedia(initialDark);
	const events = new EventTarget();
	const storage = options?.storage ?? createFakeStorage();
	const addEventListener = events.addEventListener.bind(events);
	const removeEventListener = events.removeEventListener.bind(events);
	const dispatchEvent = events.dispatchEvent.bind(events);
	const fakeWindow = {
		document: fakeDocument,
		matchMedia: media.matchMedia,
		localStorage: storage,
		addEventListener,
		removeEventListener,
		dispatchEvent,
	};
	const runner = new Function(
		"document",
		"matchMedia",
		"window",
		"localStorage",
		"addEventListener",
		source,
	) as (
		doc: typeof fakeDocument,
		mm: typeof media.matchMedia,
		win: typeof fakeWindow,
		ls: FakeStorage,
		on: typeof addEventListener,
	) => void;
	runner(fakeDocument, media.matchMedia, fakeWindow, storage, addEventListener);
	return {
		documentElement,
		setDark: media.setDark,
		queries: media.queries,
		dispatchTheme: (choice: string) =>
			events.dispatchEvent(new CustomEvent("planu-theme", { detail: choice })),
	};
}

describe("system theme script", () => {
	test("applies wa-dark at load when system prefers dark and preserves other classes", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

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
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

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
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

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

	test("stored light choice wins over a dark system and ignores later system changes", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

		const { documentElement, setDark } = runThemeScript(
			source,
			["wa-theme-planu", "wa-dark", "MARKER_KEEP_CLASS"],
			true,
			{ storage: createFakeStorage("light") },
		);

		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);

		setDark(false);
		setDark(true);
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
	});

	test("stored dark choice wins over a light system and ignores later system changes", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

		const { documentElement, setDark } = runThemeScript(
			source,
			["wa-theme-planu", "wa-light", "MARKER_KEEP_CLASS"],
			false,
			{ storage: createFakeStorage("dark") },
		);

		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);
		expect(documentElement.classList.contains("MARKER_KEEP_CLASS")).toBe(true);

		setDark(true);
		setDark(false);
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);
	});

	test("unknown stored value falls back to following the system", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

		const { documentElement, setDark } = runThemeScript(
			source,
			["wa-theme-planu", "wa-light"],
			true,
			{ storage: createFakeStorage("MARKER_UNKNOWN_THEME") },
		);

		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);

		setDark(false);
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
	});

	test("planu-theme window event applies choice immediately and auto resumes following system", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

		const { documentElement, setDark, dispatchTheme } = runThemeScript(
			source,
			["wa-theme-planu", "wa-light"],
			false,
		);

		expect(documentElement.classList.contains("wa-light")).toBe(true);

		dispatchTheme("dark");
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);

		setDark(false);
		expect(documentElement.classList.contains("wa-dark")).toBe(true);

		dispatchTheme("light");
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);

		setDark(true);
		expect(documentElement.classList.contains("wa-light")).toBe(true);

		dispatchTheme("auto");
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);

		setDark(false);
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);
	});

	test("works when localStorage throws: follows system at load and still applies planu-theme events", async () => {
		const mod = await loadThemeScriptModule();
		expect(mod).toHaveProperty("default");
		const { default: source } = mod;

		const throwingStorage: FakeStorage = {
			getItem: () => {
				throw new Error("storage blocked");
			},
		};

		const { documentElement, setDark, dispatchTheme } = runThemeScript(
			source,
			["wa-theme-planu", "wa-light"],
			true,
			{ storage: throwingStorage },
		);

		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);

		dispatchTheme("light");
		expect(documentElement.classList.contains("wa-light")).toBe(true);
		expect(documentElement.classList.contains("wa-dark")).toBe(false);

		setDark(true);
		expect(documentElement.classList.contains("wa-light")).toBe(true);

		dispatchTheme("auto");
		expect(documentElement.classList.contains("wa-dark")).toBe(true);
		expect(documentElement.classList.contains("wa-light")).toBe(false);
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
