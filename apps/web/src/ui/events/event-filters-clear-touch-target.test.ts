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

afterEach(async () => {
	await setViewport(INITIAL_WIDTH, INITIAL_HEIGHT);
	for (const el of document.body.querySelectorAll("planu-event-filters")) {
		el.remove();
	}
});

test("clear filters matches Filters touch target and aligns with search and Filters (HU-1411)", async () => {
	await setViewport(320, 800);
	const el = await mount();
	await clickTag(el, "cine");

	const clear = el.shadowRoot?.querySelector<HTMLElement>("wa-button.clear");
	const filters = el.shadowRoot?.querySelector<HTMLElement>(
		"wa-button.filters-toggle",
	);
	const search = el.shadowRoot?.querySelector<HTMLElement>(
		'wa-input[type="search"]',
	);

	expect(clear).not.toBeNull();
	expect(filters).not.toBeNull();
	expect(search).not.toBeNull();

	const clearEl = clear as HTMLElement;
	const filtersEl = filters as HTMLElement;
	const searchEl = search as HTMLElement;

	// "Clear filters" must not be the extra-small variant.
	expect(clearEl.getAttribute("size")).not.toBe("xs");

	const clearRect = clearEl.getBoundingClientRect();
	const filtersRect = filtersEl.getBoundingClientRect();

	// At least 44px on phones and as tall as Filters.
	expect(clearRect.height).toBeGreaterThanOrEqual(44);
	expect(Math.abs(clearRect.height - filtersRect.height)).toBeLessThanOrEqual(
		2,
	);

	// Vertically aligned with search field and Filters between 641px and 1023px.
	await setViewport(700, 900);
	await nextFrames();
	await settle();
	const clearMid = clearEl.getBoundingClientRect();
	const filtersMid = filtersEl.getBoundingClientRect();
	// The box a person sees: the host also holds the label above it.
	const searchBox = searchEl.shadowRoot?.querySelector('[part~="base"]');
	expect(searchBox).toBeTruthy();
	const searchMid = (searchBox as Element).getBoundingClientRect();
	const clearCenter = clearMid.top + clearMid.height / 2;
	const filtersCenter = filtersMid.top + filtersMid.height / 2;
	const searchCenter = searchMid.top + searchMid.height / 2;

	expect(Math.abs(clearCenter - filtersCenter)).toBeLessThanOrEqual(4);
	expect(Math.abs(clearCenter - searchCenter)).toBeLessThanOrEqual(4);

	el.remove();
});
