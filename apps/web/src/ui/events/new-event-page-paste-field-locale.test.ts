import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import { initLocale } from "../../i18n/localization.js";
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

function setAvailability(availability: ModelAvailability): void {
	(globalThis as unknown as LanguageModelHost).LanguageModel = {
		availability: async () => availability,
	};
}

function clearAvailability(): void {
	delete (globalThis as unknown as LanguageModelHost).LanguageModel;
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function allButtonsOf(el: PlanuNewEventPage): HTMLElement[] {
	const roots: ShadowRoot[] = [];
	if (el.shadowRoot) {
		roots.push(el.shadowRoot);
		const nested = el.shadowRoot.querySelector("planu-ai-event-generator");
		if (nested?.shadowRoot) roots.push(nested.shadowRoot);
	}
	return roots.flatMap((root) => [
		...root.querySelectorAll<HTMLElement>("wa-button, button"),
	]);
}

async function mountPage(
	connectivity: Connectivity = online,
): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", "/app/events/new");
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = connectivity;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	document.body.replaceChildren();
	clearAvailability();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español, Nuevo plan muestra el campo único, Rellenar por mí, foto de un cartel y Escribirlo yo, hablando de plan", async () => {
	setAvailability("available");
	const el = await mountPage(online);

	await vi.waitFor(() =>
		expect(
			allButtonsOf(el).some((btn) =>
				/rellenar por m[ií]/i.test(normalizedText(btn)),
			),
		).toBe(true),
	);

	const heading = normalizedText(el.shadowRoot?.querySelector("h2"));
	expect(heading).toBe("Nuevo plan");

	const buttons = allButtonsOf(el).map((btn) => normalizedText(btn));
	expect(buttons.some((label) => /rellenar por m[ií]/i.test(label))).toBe(true);
	expect(buttons.some((label) => /cartel|foto/i.test(label))).toBe(true);
	expect(buttons.some((label) => /escribirlo yo/i.test(label))).toBe(true);

	const pageText = normalizedText(el.shadowRoot?.host ?? el);
	const shadowText = [
		...(el.shadowRoot?.querySelectorAll("h2, p, wa-button, label") ?? []),
	]
		.map((node) => normalizedText(node))
		.join(" ");
	expect(pageText + shadowText).not.toMatch(/\b(evento|event|new plan)\b/i);
});

test("en español y sin IA, Escribirlo yo es la acción principal y el motivo está en español hablando de plan", async () => {
	setAvailability("downloadable");
	const offlinePage = await mountPage(offline);

	await vi.waitFor(() =>
		expect(
			normalizedText(
				offlinePage.shadowRoot?.querySelector("[data-ai-unavailable]"),
			),
		).not.toBe(""),
	);

	const offlineManual =
		offlinePage.shadowRoot?.querySelector<HTMLElement>(
			'[data-mode="manual"]',
		) ?? null;
	expect(normalizedText(offlineManual)).toMatch(/escribirlo yo/i);
	expect(offlineManual?.getAttribute("variant")).toBe("brand");
	expect(offlineManual?.getAttribute("appearance")).not.toBe("outlined");

	const offlineNotice = normalizedText(
		offlinePage.shadowRoot?.querySelector("[data-ai-unavailable]"),
	);
	expect(offlineNotice).toMatch(/conexi[oó]n/i);
	expect(offlineNotice).not.toMatch(/\b(offline|event|evento)\b/i);

	offlinePage.remove();
	clearAvailability();

	const noAiPage = await mountPage(online);
	await vi.waitFor(() =>
		expect(
			normalizedText(
				noAiPage.shadowRoot?.querySelector("[data-ai-unavailable]"),
			),
		).not.toBe(""),
	);

	const noAiNotice = normalizedText(
		noAiPage.shadowRoot?.querySelector("[data-ai-unavailable]"),
	);
	expect(noAiNotice).toMatch(/navegador|dispositivo/i);
	expect(noAiNotice).not.toMatch(/\b(browser|device|event|evento)\b/i);
});
