import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
import { initLocale } from "../../i18n/localization.js";
import { claimShared } from "../shared-image-inbox.js";
import "./new-event-page.js";
import type { PlanuNewEventPage } from "./new-event-page.js";

const online: Connectivity = {
	online: () => true,
	subscribe: () => () => {},
};

interface LanguageModelHost {
	LanguageModel?: { availability: () => Promise<ModelAvailability> };
}

function clearAvailability(): void {
	delete (globalThis as unknown as LanguageModelHost).LanguageModel;
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

async function mountPage(): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", "/app/events/new");
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = online;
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
	claimShared();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español y sin IA, el motivo y la acción principal usan «plan» y dicen «Escribirlo yo»", async () => {
	clearAvailability();
	const el = await mountPage();

	await vi.waitFor(() =>
		expect(
			normalizedText(el.shadowRoot?.querySelector("[data-ai-unavailable]")),
		).toBeTruthy(),
	);

	const notice = normalizedText(
		el.shadowRoot?.querySelector("[data-ai-unavailable]"),
	);
	const manual = el.shadowRoot?.querySelector<HTMLElement>(
		'[data-mode="manual"]',
	);

	expect(normalizedText(manual)).toBe("Escribirlo yo");
	expect(manual?.getAttribute("variant")).toBe("brand");
	expect(manual?.getAttribute("appearance")).toBe("accent");
	expect(notice).toMatch(/plan/i);
	expect(notice).not.toMatch(/\bevento\b/i);
	expect(notice).not.toMatch(/\bevent\b/i);
	// Sin IA: sin campo de pegar ni botones de IA.
	expect(el.shadowRoot?.querySelector('[data-mode="image"]')).toBeNull();
	expect(el.shadowRoot?.querySelector("[data-fill]")).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-textarea")).toBeNull();
});
