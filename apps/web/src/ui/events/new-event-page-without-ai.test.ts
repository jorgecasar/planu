import { afterEach, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import "./new-event-page.js";
import type { PlanuNewEventPage } from "./new-event-page.js";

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

test("mientras comprueba si hay IA muestra indicador de carga y no muestra el aviso de indisponibilidad", async () => {
	let resolveAvailability!: (value: ModelAvailability) => void;
	setAvailability(
		() =>
			new Promise<ModelAvailability>((resolve) => {
				resolveAvailability = resolve;
			}),
	);

	const el = await mount();

	expect(loadingIndicator(el)).not.toBeNull();
	expect(el.shadowRoot?.querySelector("[data-ai-unavailable]")).toBeNull();

	resolveAvailability("available");
	await vi.waitFor(() =>
		expect(option(el, "image")?.hasAttribute("disabled")).toBe(false),
	);

	expect(el.shadowRoot?.querySelector("wa-spinner")).toBeNull();
	expect(el.shadowRoot?.querySelector('[aria-busy="true"]')).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-ai-unavailable]")).toBeNull();
});

test("sin conexión y sin modelo local, escribir a mano es la acción principal y se explica que falta conexión", async () => {
	setAvailability(async () => "downloadable");
	const el = await mount(offline);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBeTruthy(),
	);

	const manual = option(el, "manual");
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).not.toBe("outlined");
	expect(manual?.getAttribute("appearance")).not.toBe("plain");

	expect(option(el, "image")?.hasAttribute("disabled")).toBe(true);
	expect(option(el, "image")?.getAttribute("appearance")).not.toBe("accent");

	const notice =
		el.shadowRoot?.querySelector("[data-ai-unavailable]")?.textContent ?? "";
	expect(notice).toMatch(/offline|connection|internet|network/i);
});

test("cuando el navegador o dispositivo no tiene IA y no hay nube, escribir a mano es la acción principal y se dice el motivo", async () => {
	clearAvailability();
	const el = await mount(online);

	await vi.waitFor(() =>
		expect(
			el.shadowRoot
				?.querySelector("[data-ai-unavailable]")
				?.textContent?.trim(),
		).toBeTruthy(),
	);

	const manual = option(el, "manual");
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).not.toBe("outlined");
	expect(manual?.getAttribute("appearance")).not.toBe("plain");

	expect(option(el, "image")?.hasAttribute("disabled")).toBe(true);
	for (const selector of ["wa-textarea", "[data-fill]"]) {
		expect(
			el.shadowRoot?.querySelector(selector)?.hasAttribute("disabled"),
		).toBe(true);
	}
	expect(option(el, "image")?.getAttribute("appearance")).not.toBe("accent");

	const notice =
		el.shadowRoot?.querySelector("[data-ai-unavailable]")?.textContent ?? "";
	expect(notice).toMatch(/browser|device/i);
	expect(notice).not.toMatch(/offline/i);
});
