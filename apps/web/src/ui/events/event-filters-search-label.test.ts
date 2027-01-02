import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import axe from "axe-core";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "./event-filters.js";
import type { PlanuEventFilters } from "./event-filters.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const INITIAL_VIEWPORT = {
	width: window.innerWidth,
	height: window.innerHeight,
};

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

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

function accessibleName(node: Element): string {
	axe.setup(document.body);
	try {
		return axe.commons.text.accessibleText(node).replace(/\s+/g, " ").trim();
	} finally {
		axe.teardown();
	}
}

function hasVisibleLabelBox(searchHost: HTMLElement): boolean {
	const labelPart =
		searchHost.shadowRoot?.querySelector<HTMLElement>('[part~="label"]');
	if (!labelPart) return false;
	const style = getComputedStyle(labelPart);
	if (style.display === "none" || style.visibility === "hidden") return false;
	const rect = labelPart.getBoundingClientRect();
	return rect.width > 1 && rect.height > 1;
}

afterEach(async () => {
	document.body.replaceChildren();
	await setViewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

for (const [label, width, height] of [
	["mobile (390px)", 390, 844],
	["desktop (1280px)", 1280, 800],
] as const) {
	test(`search field has no visible label box or label spacing and keeps its accessible name on ${label}`, async () => {
		await setViewport(width, height);
		const el = document.createElement(
			"planu-event-filters",
		) as PlanuEventFilters;
		el.availableTags = ["music"];
		document.body.append(el);
		await el.updateComplete;

		const search = el.shadowRoot?.querySelector<InputHost>(
			'wa-input[type="search"]',
		);
		expect(search).not.toBeNull();
		if (!search) return;
		await search.updateComplete;
		await nextFrames();

		const nativeInput = search.shadowRoot?.querySelector("input");
		const basePart =
			search.shadowRoot?.querySelector<HTMLElement>('[part~="base"]');
		expect(nativeInput).not.toBeNull();
		expect(basePart).not.toBeNull();
		if (!nativeInput || !basePart) return;

		// No visible label box is rendered.
		expect(hasVisibleLabelBox(search)).toBe(false);

		// No residual vertical spacing from a hidden label above the input control.
		const hostRect = search.getBoundingClientRect();
		const baseRect = basePart.getBoundingClientRect();
		expect(baseRect.top - hostRect.top).toBeLessThanOrEqual(2);

		// Computed accessible name is "Search" on the inner focusable <input>,
		// independent of the placeholder.
		expect(accessibleName(nativeInput)).toBe("Search");
		nativeInput.placeholder = "";
		expect(accessibleName(nativeInput)).toBe("Search");

		// Typing a search query must not leak into the accessible name.
		nativeInput.value = "MARKER_QUERY_HU1457";
		nativeInput.dispatchEvent(
			new Event("input", { bubbles: true, composed: true }),
		);
		await el.updateComplete;
		expect(accessibleName(nativeInput)).toBe("Search");
	});
}
