import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import axe from "axe-core";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "../events/events-view.js";
import "./month-menu.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const INITIAL_VIEWPORT = {
	width: window.innerWidth,
	height: window.innerHeight,
};

type MenuProbe = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

type CheckboxHost = HTMLElement & {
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

function visibleToggleText(button: Element): string {
	const clone = button.cloneNode(true) as Element;
	for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
		hidden.remove();
	}
	return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function accessibleName(node: Element): string {
	axe.setup(document.body);
	try {
		return axe.commons.text.accessibleText(node).replace(/\s+/g, " ").trim();
	} finally {
		axe.teardown();
	}
}

function formatEs(
	year: number,
	monthIndex: number,
	options: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat("es", options).format(
		new Date(year, monthIndex, 1),
	);
}

function expectedAccessibleName(shortLabel: string, fullLabel: string): string {
	return `${shortLabel}, ${fullLabel}`;
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
	return !(
		a.right <= b.left + 1 ||
		a.left >= b.right - 1 ||
		a.bottom <= b.top + 1 ||
		a.top >= b.bottom - 1
	);
}

function centerY(rect: DOMRect): number {
	return rect.top + rect.height / 2;
}

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(async () => {
	document.body.replaceChildren();
	await setViewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("in Spanish, the month button uses Intl short month without year in current year, adds year in another year, and exposes full month and year as accessible name", async () => {
	await setViewport(390, 844);
	const menu = document.createElement(
		"planu-month-menu",
	) as unknown as MenuProbe;
	menu.events = [];
	menu.today = new Date(2026, 8, 15, 12, 0, 0, 0);
	document.body.append(menu);
	await menu.updateComplete;

	const btn = menu.shadowRoot?.querySelector<HTMLButtonElement>(".toggle");
	const cal = menu.shadowRoot?.querySelector("planu-month-calendar");
	expect(btn).not.toBeNull();
	expect(cal).not.toBeNull();
	if (!btn || !cal) return;

	// Current year: September 2026.
	const expectedSep2026Short = formatEs(2026, 8, { month: "short" });
	const expectedSep2026Full = formatEs(2026, 8, {
		month: "long",
		year: "numeric",
	});
	const expectedSep2026Name = expectedAccessibleName(
		expectedSep2026Short,
		expectedSep2026Full,
	);
	expect(visibleToggleText(btn)).toBe(expectedSep2026Short);
	expect(visibleToggleText(btn)).not.toContain("2026");
	expect(btn.getAttribute("aria-label")).toBe(expectedSep2026Name);
	expect(accessibleName(btn)).toBe(expectedSep2026Name);

	// Different year: September 2027.
	cal.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2027, 8, 1),
		}),
	);
	await menu.updateComplete;

	const expectedSep2027Short = formatEs(2027, 8, {
		month: "short",
		year: "numeric",
	});
	const expectedSep2027Full = formatEs(2027, 8, {
		month: "long",
		year: "numeric",
	});
	const expectedSep2027Name = expectedAccessibleName(
		expectedSep2027Short,
		expectedSep2027Full,
	);
	expect(visibleToggleText(btn)).toBe(expectedSep2027Short);
	expect(visibleToggleText(btn)).toContain("2027");
	expect(btn.getAttribute("aria-label")).toBe(expectedSep2027Name);
	expect(accessibleName(btn)).toBe(expectedSep2027Name);
});

test("in Spanish at 320px with 12 active filters, a non-current year and typed search, the row fits without overlap or horizontal scroll and keeps localized accessible names", async () => {
	await setViewport(320, 640);
	const ownerId = "u-hu1457-es-320";
	const twelveTags = Array.from(
		{ length: 12 },
		(_, index) => `etiqueta-${String(index + 1).padStart(2, "0")}`,
	);
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.user = { uid: ownerId };
	view.eventsSnapshot = {
		status: "ready",
		events: [
			{
				id: "ev-es-1",
				title: "Concierto",
				description: "",
				location: "",
				startDate: new Date(2026, 8, 20, 18, 0, 0, 0),
				endDate: new Date(2026, 8, 20, 20, 0, 0, 0),
				imageUrl: "",
				userId: ownerId,
				memberIds: [ownerId],
				roles: {},
				allDay: false,
				isPublic: false,
				tags: twelveTags,
				createdAt: null,
			} satisfies StoredEvent,
		],
	};
	document.body.append(view);
	await view.updateComplete;

	const filters = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete?: Promise<unknown> }
	>("planu-event-filters");
	const menu = view.shadowRoot?.querySelector<MenuProbe>("planu-month-menu");
	await filters?.updateComplete;
	await menu?.updateComplete;
	expect(filters).not.toBeNull();
	expect(menu).not.toBeNull();
	if (!filters || !menu) return;

	// Switch month to September 2027 (long short month + non-current year in es).
	menu.today = new Date(2026, 8, 15, 12, 0, 0, 0);
	await menu.updateComplete;
	menu.shadowRoot?.querySelector("planu-month-calendar")?.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2027, 8, 1),
		}),
	);
	await menu.updateComplete;

	// Select 12 tags so the counter has 2 digits.
	for (const tag of twelveTags) {
		const checkbox = filters.shadowRoot?.querySelector<CheckboxHost>(
			`wa-checkbox[value="${tag}"]`,
		);
		await checkbox?.updateComplete;
		checkbox?.shadowRoot?.querySelector("input")?.click();
	}
	await settle();
	await filters.updateComplete;

	// Type into search.
	const search = filters.shadowRoot?.querySelector<InputHost>(
		'wa-input[type="search"]',
	);
	expect(search).not.toBeNull();
	if (!search) return;
	await search.updateComplete;
	const nativeInput = search.shadowRoot?.querySelector("input");
	expect(nativeInput).not.toBeNull();
	if (!nativeInput) return;
	nativeInput.value = "MARKER_ES_320_HU1457";
	nativeInput.dispatchEvent(
		new Event("input", { bubbles: true, composed: true }),
	);
	await view.updateComplete;
	await nextFrames();

	const filtersBtn = filters.shadowRoot?.querySelector<HTMLElement>(
		"wa-button.filters-toggle",
	);
	const monthBtn = menu.shadowRoot?.querySelector<HTMLButtonElement>(".toggle");
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!filtersBtn || !monthBtn) return;

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(
		Math.abs(centerY(searchRect) - centerY(filtersRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(searchRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);

	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);

	for (const rect of [searchRect, filtersRect, monthRect]) {
		expect(rect.left).toBeGreaterThanOrEqual(-1);
		expect(rect.right).toBeLessThanOrEqual(321);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);

	expect(visibleToggleText(monthBtn)).toContain("2027");
	expect(accessibleName(nativeInput)).toBe("Buscar");
	expect(accessibleName(filtersBtn)).toMatch(/filtros.*12/i);
});
