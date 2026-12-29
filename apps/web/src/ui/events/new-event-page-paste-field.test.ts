import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import {
	type AiModelPort,
	aiModelContext,
} from "../../application/ports/ai-model.js";
import {
	type PageReaderPort,
	pageReaderContext,
} from "../../application/ports/page-reader.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { ModelLike } from "./ai-model-session.js";
import "./new-event-page.js";
import type { PlanuNewEventPage } from "./new-event-page.js";

const DEFAULT_USER: SessionUser = {
	uid: "test-user-paste",
	email: "paste@example.com",
	displayName: "Paste User",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const online: Connectivity = {
	online: () => true,
	subscribe: () => () => {},
};

const offline: Connectivity = {
	online: () => false,
	subscribe: () => () => {},
};

interface LanguageModelHost {
	LanguageModel?: { availability: () => Promise<ModelAvailability> };
}

function setAvailability(
	availability: ModelAvailability | (() => Promise<ModelAvailability>),
): void {
	const fn =
		typeof availability === "function"
			? availability
			: async () => availability;
	(globalThis as unknown as LanguageModelHost).LanguageModel = {
		availability: fn,
	};
}

function clearAvailability(): void {
	delete (globalThis as unknown as LanguageModelHost).LanguageModel;
}

function createFakePorts(
	options: { readImpl?: PageReaderPort["read"]; title?: string } = {},
) {
	const title = options.title ?? "MARKER_GENERATED_PLAN";
	const generateContent = vi.fn(async () => ({
		response: {
			text: () =>
				JSON.stringify({
					title,
					description: "Plan details",
					location: "Teatro Central",
					startDate: "2027-06-12T20:00",
					endDate: "2027-06-12T22:00",
				}),
			inferenceSource: "on_device",
		},
	}));
	const aiModel: AiModelPort = {
		build: vi.fn(
			async (): Promise<ModelLike> => ({
				initializeDeviceModel: async () => {},
				generateContent,
			}),
		),
	};
	const pageReader: PageReaderPort = {
		read: vi.fn(
			options.readImpl ??
				(async (url: string) => ({
					url,
					title: "Event Page",
					text: "MARKER_PAGE_BODY: Concert on Saturday at 20:00 in Teatro Central.",
				})),
		),
	};
	return { aiModel, pageReader, generateContent };
}

async function mountPage(
	ports: ReturnType<typeof createFakePorts> = createFakePorts(),
	connectivity: Connectivity = online,
): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", "/app/events/new");
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: DEFAULT_USER,
	});
	new ContextProvider(host, {
		context: aiModelContext,
		initialValue: ports.aiModel,
	});
	new ContextProvider(host, {
		context: pageReaderContext,
		initialValue: ports.pageReader,
	});
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = connectivity;
	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return el;
}

/** Searches the page shadow root and an embedded generator shadow root if present. */
function shadowRootsOf(el: PlanuNewEventPage): ShadowRoot[] {
	const roots: ShadowRoot[] = [];
	if (el.shadowRoot) {
		roots.push(el.shadowRoot);
		const nested = el.shadowRoot.querySelector("planu-ai-event-generator");
		if (nested?.shadowRoot) roots.push(nested.shadowRoot);
	}
	return roots;
}

type PasteField = HTMLElement & { value: string; disabled?: boolean };

function pasteFieldOf(el: PlanuNewEventPage): PasteField | null {
	for (const root of shadowRootsOf(el)) {
		const field = root.querySelector<PasteField>("wa-textarea, textarea");
		if (field) return field;
	}
	return null;
}

function allButtonsOf(el: PlanuNewEventPage): HTMLElement[] {
	return shadowRootsOf(el).flatMap((root) => [
		...root.querySelectorAll<HTMLElement>("wa-button, button"),
	]);
}

function buttonMatching(
	el: PlanuNewEventPage,
	pattern: RegExp,
): HTMLElement | null {
	return (
		allButtonsOf(el).find((btn) => pattern.test(btn.textContent ?? "")) ?? null
	);
}

function fillButtonOf(el: PlanuNewEventPage): HTMLElement | null {
	return buttonMatching(el, /fill it in for me/i);
}

function manualButtonOf(el: PlanuNewEventPage): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>('[data-mode="manual"]') ??
		buttonMatching(el, /write it myself/i)
	);
}

function posterControlOf(el: PlanuNewEventPage): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>('[data-mode="image"]') ??
		buttonMatching(el, /poster|photo/i)
	);
}

function enterPasteValue(el: PlanuNewEventPage, value: string): void {
	const field = pasteFieldOf(el);
	if (!field) throw new Error("Paste field not found");
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

afterEach(() => {
	document.body.replaceChildren();
	clearAvailability();
	vi.restoreAllMocks();
});

test("en Nuevo plan ofrece un solo campo para enlace o texto, Rellenar por mí, foto de un cartel y Escribirlo yo", async () => {
	setAvailability("available");
	const el = await mountPage();

	await vi.waitFor(() => expect(fillButtonOf(el)).not.toBeNull());

	const heading = el.shadowRoot?.querySelector("h2")?.textContent?.trim() ?? "";
	expect(heading).toMatch(/new plan/i);
	expect(heading).not.toMatch(/event/i);

	expect(pasteFieldOf(el)).not.toBeNull();
	expect(el.shadowRoot?.querySelector('[data-mode="text"]')).toBeNull();
	expect(el.shadowRoot?.querySelector('[data-mode="link"]')).toBeNull();

	const fill = fillButtonOf(el);
	expect(fill?.hasAttribute("disabled")).toBe(true);

	const poster = posterControlOf(el);
	expect(poster).not.toBeNull();
	expect(poster?.hasAttribute("disabled")).toBe(false);

	const manual = manualButtonOf(el);
	expect(manual).not.toBeNull();
	expect(manual?.textContent?.trim()).toMatch(/write it myself/i);
	expect(manual?.hasAttribute("disabled")).toBe(false);
});

test("pegar un enlace y pulsar Rellenar por mí decide que es un enlace, lee la página y abre el editor con infoUrl", async () => {
	setAvailability("available");
	const ports = createFakePorts({ title: "MARKER_LINK_PLAN" });
	const el = await mountPage(ports);
	const url = "https://example.com/MARKER_PASTE_LINK";

	await vi.waitFor(() => expect(pasteFieldOf(el)).not.toBeNull());
	enterPasteValue(el, url);
	await el.updateComplete;

	expect(ports.pageReader.read).not.toHaveBeenCalled();
	expect(ports.generateContent).not.toHaveBeenCalled();

	const fill = fillButtonOf(el);
	expect(fill?.hasAttribute("disabled")).toBe(false);
	fill?.click();

	await vi.waitFor(() =>
		expect(ports.pageReader.read).toHaveBeenCalledExactlyOnceWith(url),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true),
	);

	const editor = el.shadowRoot?.querySelector("planu-event-editor");
	expect(JSON.stringify(ports.generateContent.mock.calls[0])).toContain(
		"MARKER_PAGE_BODY",
	);
	expect(editor?.draft?.title).toBe("MARKER_LINK_PLAN");
	expect(editor?.draft?.infoUrl).toBe(url);
});

test("pegar una dirección sin https y pulsar Rellenar por mí la trata como enlace con https", async () => {
	setAvailability("available");
	const ports = createFakePorts({ title: "MARKER_BARE_PLAN" });
	const el = await mountPage(ports);

	await vi.waitFor(() => expect(pasteFieldOf(el)).not.toBeNull());
	enterPasteValue(el, "example.com/MARKER_BARE_PASTE");
	await el.updateComplete;

	fillButtonOf(el)?.click();

	await vi.waitFor(() =>
		expect(ports.pageReader.read).toHaveBeenCalledExactlyOnceWith(
			"https://example.com/MARKER_BARE_PASTE",
		),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true),
	);
	expect(
		el.shadowRoot?.querySelector("planu-event-editor")?.draft?.infoUrl,
	).toBe("https://example.com/MARKER_BARE_PASTE");
});

test("pegar texto libre y pulsar Rellenar por mí decide que es texto, no lee páginas y abre el editor", async () => {
	setAvailability("available");
	const ports = createFakePorts({ title: "MARKER_TEXT_PLAN" });
	const el = await mountPage(ports);
	const text = "MARKER_FREE_TEXT: Dinner on Friday at 21:00 at Casa Pepe";

	await vi.waitFor(() => expect(pasteFieldOf(el)).not.toBeNull());
	enterPasteValue(el, text);
	await el.updateComplete;

	const fill = fillButtonOf(el);
	expect(fill?.hasAttribute("disabled")).toBe(false);
	fill?.click();

	await vi.waitFor(() => expect(ports.generateContent).toHaveBeenCalledOnce());
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true),
	);

	expect(ports.pageReader.read).not.toHaveBeenCalled();
	expect(JSON.stringify(ports.generateContent.mock.calls[0])).toContain(
		"MARKER_FREE_TEXT",
	);
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.draft?.title).toBe(
		"MARKER_TEXT_PLAN",
	);
});

test("pegar texto con un enlace incrustado y pulsar Rellenar por mí lo trata como texto y también lee el enlace", async () => {
	setAvailability("available");
	const ports = createFakePorts({ title: "MARKER_MIXED_PLAN" });
	const el = await mountPage(ports);
	const url = "https://example.com/MARKER_EMBEDDED_LINK";
	const mixed = `MARKER_USER_NOTE: Concert on Saturday ${url}`;

	await vi.waitFor(() => expect(pasteFieldOf(el)).not.toBeNull());
	enterPasteValue(el, mixed);
	await el.updateComplete;

	fillButtonOf(el)?.click();

	await vi.waitFor(() =>
		expect(ports.pageReader.read).toHaveBeenCalledExactlyOnceWith(url),
	);
	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true),
	);
	expect(JSON.stringify(ports.generateContent.mock.calls[0])).toContain(
		"MARKER_USER_NOTE",
	);
	expect(JSON.stringify(ports.generateContent.mock.calls[0])).toContain(
		"MARKER_PAGE_BODY",
	);
});

test("sin conexión y sin modelo local, Escribirlo yo es la acción principal y se muestra el motivo", async () => {
	setAvailability("downloadable");
	const el = await mountPage(createFakePorts(), offline);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBeTruthy(),
	);

	const manual = manualButtonOf(el);
	expect(manual?.textContent?.trim()).toMatch(/write it myself/i);
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).not.toBe("outlined");
	expect(manual?.getAttribute("appearance")).not.toBe("plain");

	const fill = fillButtonOf(el);
	expect(fill?.hasAttribute("disabled")).toBe(true);
	expect(fill?.getAttribute("appearance")).not.toBe("accent");

	const poster = posterControlOf(el);
	expect(poster?.hasAttribute("disabled")).toBe(true);
	expect(poster?.getAttribute("appearance")).not.toBe("accent");

	const notice =
		el.shadowRoot?.querySelector("[data-ai-unavailable]")?.textContent ?? "";
	expect(notice).toMatch(/offline|connection|internet|network/i);
	expect(notice).not.toMatch(/\bevent\b/i);
});

test("sin IA en el navegador ni en la nube, Escribirlo yo es la acción principal con el motivo y abre el editor", async () => {
	clearAvailability();
	const el = await mountPage(createFakePorts(), online);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBeTruthy(),
	);

	const manual = manualButtonOf(el);
	expect(manual?.textContent?.trim()).toMatch(/write it myself/i);
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).not.toBe("outlined");
	expect(manual?.getAttribute("appearance")).not.toBe("plain");

	expect(fillButtonOf(el)?.hasAttribute("disabled")).toBe(true);
	expect(posterControlOf(el)?.hasAttribute("disabled")).toBe(true);

	const notice =
		el.shadowRoot?.querySelector("[data-ai-unavailable]")?.textContent ?? "";
	expect(notice).toMatch(/browser|device/i);
	expect(notice).not.toMatch(/offline/i);
	expect(notice).not.toMatch(/\bevent\b/i);

	manual?.click();
	await el.updateComplete;
	expect(window.location.search).toBe("?mode=manual");
	expect(el.shadowRoot?.querySelector("planu-event-editor")?.open).toBe(true);
});
