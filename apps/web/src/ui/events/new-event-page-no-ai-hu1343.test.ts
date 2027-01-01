import { afterEach, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import { claimShared, expectSharedImage } from "../shared-image-inbox.js";
import "./new-event-page.js";
import type { PlanuNewEventPage } from "./new-event-page.js";

const online: Connectivity = {
	online: () => true,
	subscribe: () => () => {},
};

interface LanguageModelHost {
	LanguageModel?: { availability: () => Promise<ModelAvailability> };
}

function setAvailability(availability: () => Promise<ModelAvailability>): void {
	(globalThis as unknown as LanguageModelHost).LanguageModel = {
		availability,
	};
}

function clearAvailability(): void {
	delete (globalThis as unknown as LanguageModelHost).LanguageModel;
}

let mounted: PlanuNewEventPage | undefined;

afterEach(() => {
	mounted?.remove();
	mounted = undefined;
	clearAvailability();
	claimShared();
});

async function mount(
	connectivity: Connectivity = online,
): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", "/app/events/new");
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = connectivity;
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	return el;
}

const option = (el: PlanuNewEventPage, mode: string) =>
	el.shadowRoot?.querySelector<HTMLElement>(`[data-mode="${mode}"]`) ?? null;

const loadingIndicator = (el: PlanuNewEventPage) =>
	el.shadowRoot?.querySelector(
		'wa-spinner, [aria-busy="true"], [role="status"]',
	) ?? null;

test("sin IA disponible se muestra solo el motivo y Escribirlo yo como acción principal, sin campo de pegar ni botones de IA", async () => {
	clearAvailability();
	const el = await mount(online);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBe(
			"The AI is not available in this browser or device. You can write the plan yourself.",
		),
	);

	const manual = option(el, "manual");
	expect(manual?.textContent?.trim()).toBe("I'll write it myself");
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).toBe("accent");

	expect(option(el, "image")).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-fill]")).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
});

test("con IA disponible, o descargable, la pantalla queda como hoy", async () => {
	setAvailability(async () => "downloadable");
	const el = await mount(online);

	await vi.waitFor(() => expect(option(el, "image")).not.toBeNull());

	expect(el.shadowRoot?.querySelector("[data-ai-unavailable]")).toBeNull();
	expect(option(el, "image")?.hasAttribute("disabled")).toBe(false);
	expect(el.shadowRoot?.querySelector("wa-textarea")).not.toBeNull();
	const fill = el.shadowRoot?.querySelector<HTMLElement>("[data-fill]");
	expect(fill).not.toBeNull();
	expect(fill?.textContent?.trim()).toBe("Fill it in for me");
	const manual = option(el, "manual");
	expect(manual?.textContent?.trim()).toBe("I'll write it myself");
	expect(manual?.getAttribute("variant")).toBe("neutral");
	expect(manual?.getAttribute("appearance")).toBe("outlined");
});

test("mientras se comprueba la disponibilidad no aparecen y desaparecen controles", async () => {
	let resolveAvailability!: (value: ModelAvailability) => void;
	setAvailability(
		() =>
			new Promise<ModelAvailability>((resolve) => {
				resolveAvailability = resolve;
			}),
	);

	const el = await mount(online);

	expect(loadingIndicator(el)).not.toBeNull();
	expect(option(el, "image")).toBeNull();
	// Writing it by hand needs no check: it is there from the start and stays put.
	const manual = option(el, "manual");
	expect(manual).not.toBeNull();
	expect(el.shadowRoot?.querySelector("[data-fill]")).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-ai-unavailable]")).toBeNull();

	resolveAvailability("unavailable");
	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBeTruthy(),
	);

	expect(loadingIndicator(el)).toBeNull();
	expect(option(el, "image")).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-fill]")).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
	expect(option(el, "manual")).toBe(manual);
	expect(option(el, "manual")?.textContent?.trim()).toBe(
		"I'll write it myself",
	);
});

function editorOf(el: PlanuNewEventPage) {
	return el.shadowRoot?.querySelector("planu-event-editor") as
		| (HTMLElement & { draft?: Record<string, unknown>; open?: boolean })
		| null;
}

test("un enlace compartido desde otra app no se pierde cuando no hay IA", async () => {
	clearAvailability();
	expectSharedImage(
		Promise.resolve("https://example.com/MARKER_SHARED_PLAN_NO_AI"),
	);
	const el = await mount(online);

	await vi.waitFor(() => expect(option(el, "manual")).not.toBeNull());
	await new Promise((resolve) => setTimeout(resolve, 80));
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")).toBeNull();
	const editor = editorOf(el);
	expect(editor?.open).toBe(true);
	expect(JSON.stringify(editor?.draft ?? {})).toContain(
		"MARKER_SHARED_PLAN_NO_AI",
	);
});

test("un texto compartido desde otra app no se pierde cuando no hay IA", async () => {
	clearAvailability();
	expectSharedImage(
		Promise.resolve("MARKER_SHARED_TEXT_PLAN Cena el viernes a las 20:00"),
	);
	const el = await mount(online);

	await vi.waitFor(() => expect(option(el, "manual")).not.toBeNull());
	await new Promise((resolve) => setTimeout(resolve, 80));
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("planu-ai-event-generator")).toBeNull();
	const editor = editorOf(el);
	expect(editor?.open).toBe(true);
	expect(JSON.stringify(editor?.draft ?? {})).toContain(
		"MARKER_SHARED_TEXT_PLAN",
	);
});

test("un texto compartido sin IA abre el editor con el borrador y sin aviso de generado por IA", async () => {
	clearAvailability();
	expectSharedImage(
		Promise.resolve(
			"MARKER_SHARED_TEXT_PLAN_NO_AI_NOTICE Cena el viernes a las 20:00",
		),
	);
	const el = await mount(online);

	await vi.waitFor(() => expect(option(el, "manual")).not.toBeNull());
	await new Promise((resolve) => setTimeout(resolve, 80));
	await el.updateComplete;

	const editor = editorOf(el);
	expect(editor?.open).toBe(true);
	expect(JSON.stringify(editor?.draft ?? {})).toContain(
		"MARKER_SHARED_TEXT_PLAN_NO_AI_NOTICE",
	);

	const notice = editor?.shadowRoot?.querySelector("wa-callout");
	const noticeText = notice?.textContent?.replace(/\s+/g, " ").trim() ?? "";
	expect(noticeText).not.toContain("Generated");
	expect(noticeText).not.toContain("AI");
});
