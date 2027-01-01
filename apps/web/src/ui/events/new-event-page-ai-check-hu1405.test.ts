import { afterEach, expect, test, vi } from "vitest";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { Connectivity } from "../../domain/connectivity.js";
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
});

async function mount(): Promise<PlanuNewEventPage> {
	window.history.replaceState(null, "", "/app/events/new");
	const el = document.createElement(
		"planu-new-event-page",
	) as PlanuNewEventPage;
	el.connectivity = online;
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	return el;
}

const option = (el: PlanuNewEventPage, mode: string) =>
	el.shadowRoot?.querySelector<HTMLElement>(`[data-mode="${mode}"]`) ?? null;

test("las acciones mantienen su posición cuando termina la comprobación de la IA", async () => {
	let resolveAvailability!: (value: ModelAvailability) => void;
	setAvailability(
		() =>
			new Promise<ModelAvailability>((resolve) => {
				resolveAvailability = resolve;
			}),
	);

	const el = await mount();

	const actionWhileChecking = option(el, "manual");
	expect(actionWhileChecking).not.toBeNull();
	const before = actionWhileChecking?.getBoundingClientRect();

	resolveAvailability("available");
	await vi.waitFor(() => expect(option(el, "image")).not.toBeNull());

	const actionAfter = option(el, "manual");
	expect(actionAfter).not.toBeNull();
	const after = actionAfter?.getBoundingClientRect();

	expect(after?.top).toBe(before?.top);
	expect(after?.left).toBe(before?.left);
});

test("mientras comprueba, el lector de pantalla oye el mensaje de espera una vez, no el spinner y el texto", async () => {
	setAvailability(() => new Promise<ModelAvailability>(() => {}));

	const el = await mount();

	const liveRegion = el.shadowRoot?.querySelector("[aria-live='polite']");
	expect(liveRegion).not.toBeNull();

	const message = "Checking whether the AI is available…";
	const text = liveRegion?.textContent?.replace(/\s+/g, " ").trim() ?? "";
	const occurrences = text.split(message).length - 1;
	expect(occurrences).toBe(1);

	const spinner = el.shadowRoot?.querySelector("wa-spinner");
	expect(spinner).not.toBeNull();
	expect(spinner?.getAttribute("aria-hidden")).toBe("true");
});
