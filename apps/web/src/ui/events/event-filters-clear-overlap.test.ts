import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "./event-filters.js";
import type { PlanuEventFilters } from "./event-filters.js";

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const nextFrames = (): Promise<void> =>
	new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});

async function setViewport(width: number, height: number): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
	await settle();
	await nextFrames();
}

async function mount(): Promise<PlanuEventFilters> {
	const el = document.createElement("planu-event-filters") as PlanuEventFilters;
	el.availableTags = ["arte", "cine"];
	document.body.append(el);
	await el.updateComplete;
	return el;
}

type CheckboxHost = HTMLElement & {
	updateComplete?: Promise<unknown>;
};

async function clickTag(el: PlanuEventFilters, tag: string): Promise<void> {
	const host = el.shadowRoot?.querySelector<CheckboxHost>(
		`wa-checkbox[value="${tag}"]`,
	);
	await host?.updateComplete;
	host?.shadowRoot?.querySelector("input")?.click();
	await settle();
	await el.updateComplete;
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
	return !(
		a.right <= b.left + 1 ||
		a.left >= b.right - 1 ||
		a.bottom <= b.top + 1 ||
		a.top >= b.bottom - 1
	);
}

afterEach(async () => {
	await setViewport(INITIAL_WIDTH, INITIAL_HEIGHT);
	for (const el of document.body.querySelectorAll("planu-event-filters")) {
		el.remove();
	}
});

for (const width of [320, 390]) {
	test(`with a filter active at ${width}px, the search field keeps its full width and the clear-filters button does not overlap it`, async () => {
		await setViewport(width, 800);
		const el = await mount();

		const searchBefore = el.shadowRoot?.querySelector<HTMLElement>(
			'wa-input[type="search"]',
		);
		expect(searchBefore).not.toBeNull();
		const widthBefore = (searchBefore as HTMLElement).getBoundingClientRect()
			.width;

		await clickTag(el, "cine");

		const search = el.shadowRoot?.querySelector<HTMLElement>(
			'wa-input[type="search"]',
		);
		const clear = el.shadowRoot?.querySelector<HTMLElement>("wa-button.clear");

		expect(search).not.toBeNull();
		expect(clear).not.toBeNull();

		const searchRect = (search as HTMLElement).getBoundingClientRect();
		const clearRect = (clear as HTMLElement).getBoundingClientRect();

		// "Conserva todo su ancho": same width as before the filter/clear button appeared.
		const keepsFullWidth = searchRect.width >= widthBefore - 1;
		// "Quitar filtros no lo tapa": the button must not cover the search field.
		const overlaps = rectsOverlap(searchRect, clearRect);

		expect(keepsFullWidth && !overlaps).toBe(true);

		el.remove();
	});

	test(`with a filter active at ${width}px, typed text in the search field is not covered by the clear-filters button`, async () => {
		await setViewport(width, 800);
		const el = await mount();
		await clickTag(el, "cine");

		const search = el.shadowRoot?.querySelector<
			HTMLElement & { value: string }
		>('wa-input[type="search"]');
		expect(search).not.toBeNull();
		(search as HTMLElement & { value: string }).value =
			"MARKER_HU1399 texto visible";
		(search as HTMLElement).dispatchEvent(
			new Event("input", { bubbles: true, composed: true }),
		);
		await settle();
		await el.updateComplete;

		const clear = el.shadowRoot?.querySelector<HTMLElement>("wa-button.clear");
		expect(clear).not.toBeNull();

		// The native input holds the visible typed text.
		const nativeInput = (search as HTMLElement).shadowRoot?.querySelector(
			"input",
		);
		expect(nativeInput).not.toBeNull();

		const textRect = (nativeInput as HTMLInputElement).getBoundingClientRect();
		const clearRect = (clear as HTMLElement).getBoundingClientRect();
		const searchRect = (search as HTMLElement).getBoundingClientRect();
		const buttonCoversTypedText =
			rectsOverlap(textRect, clearRect) || rectsOverlap(searchRect, clearRect);

		// "Lo escrito en el buscador se lee sin que el botón lo tape"
		expect(buttonCoversTypedText).toBe(false);

		el.remove();
	});
}
