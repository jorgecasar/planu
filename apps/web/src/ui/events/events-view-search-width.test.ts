import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const INITIAL_VIEWPORT = {
	width: window.innerWidth,
	height: window.innerHeight,
};

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type MenuProbe = HTMLElement & {
	today?: Date;
	updateComplete: Promise<unknown>;
};

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

type CheckboxHost = HTMLElement & {
	updateComplete?: Promise<unknown>;
};

const TWELVE_TAGS = Array.from(
	{ length: 12 },
	(_, index) => `tag-${String(index + 1).padStart(2, "0")}`,
);

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-hu1457-width-${nextOwnerSeq}`;
}

function makeEvent(
	id: string,
	ownerId: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent {
	return {
		id,
		title: `Plan ${id}`,
		description: "",
		location: "Plaza Central",
		startDate: new Date(2026, 8, 20, 18, 0, 0, 0),
		endDate: new Date(2026, 8, 20, 20, 0, 0, 0),
		imageUrl: "",
		userId: ownerId,
		memberIds: [ownerId],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: TWELVE_TAGS,
		createdAt: null,
		...overrides,
	};
}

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

function getFilters(view: ViewProbe): HTMLElement | null {
	return view.shadowRoot?.querySelector("planu-event-filters") ?? null;
}

function getMonthMenu(view: ViewProbe): MenuProbe | null {
	return view.shadowRoot?.querySelector<MenuProbe>("planu-month-menu") ?? null;
}

function getSearch(view: ViewProbe): InputHost | null {
	return (
		getFilters(view)?.shadowRoot?.querySelector<InputHost>(
			'wa-input[type="search"]',
		) ?? null
	);
}

function getFiltersToggle(view: ViewProbe): HTMLElement | null {
	return (
		getFilters(view)?.shadowRoot?.querySelector<HTMLElement>(
			"wa-button.filters-toggle",
		) ?? null
	);
}

function getMonthToggle(view: ViewProbe): HTMLButtonElement | null {
	return (
		getMonthMenu(view)?.shadowRoot?.querySelector<HTMLButtonElement>(
			".toggle",
		) ?? null
	);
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

function visibleToggleText(button: Element): string {
	const clone = button.cloneNode(true) as Element;
	for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
		hidden.remove();
	}
	return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function filtersLabel(button: Element): string {
	return (button.getAttribute("aria-label") || button.textContent || "")
		.replace(/\s+/g, " ")
		.trim();
}

async function selectTags(view: ViewProbe, tags: string[]): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete?: Promise<unknown> })
		| null;
	for (const tag of tags) {
		const checkbox = filters?.shadowRoot?.querySelector<CheckboxHost>(
			`wa-checkbox[value="${tag}"]`,
		);
		await checkbox?.updateComplete;
		checkbox?.shadowRoot?.querySelector("input")?.click();
	}
	await settle();
	await filters?.updateComplete;
	await view.updateComplete;
	await nextFrames();
}

async function mountWithFiltersAndOtherYear(width: number): Promise<{
	view: ViewProbe;
	search: InputHost | null;
	filtersBtn: HTMLElement | null;
	monthBtn: HTMLButtonElement | null;
}> {
	await setViewport(width, 640);
	const ownerId = uniqueOwnerId();
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.user = { uid: ownerId };
	view.eventsSnapshot = {
		status: "ready",
		events: [makeEvent("ev-1", ownerId)],
	};
	document.body.append(view);
	await view.updateComplete;

	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete?: Promise<unknown> })
		| null;
	const menu = getMonthMenu(view);
	await filters?.updateComplete;
	await menu?.updateComplete;
	await nextFrames();

	if (menu) {
		menu.today = new Date(2026, 8, 15, 12, 0, 0, 0);
		await menu.updateComplete;
		const calendar = menu.shadowRoot?.querySelector("planu-month-calendar");
		calendar?.dispatchEvent(
			new CustomEvent("planu-month-changed", {
				detail: new Date(2027, 8, 1),
			}),
		);
		await menu.updateComplete;
	}

	await selectTags(view, TWELVE_TAGS);

	return {
		view,
		search: getSearch(view),
		filtersBtn: getFiltersToggle(view),
		monthBtn: getMonthToggle(view),
	};
}

beforeAll(async () => {
	await document.fonts.ready;
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(async () => {
	document.body.replaceChildren();
	document.documentElement.classList.remove("wa-dark");
	document.documentElement.classList.add("wa-light");
	window.scrollTo(0, 0);
	await setViewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("at 390px in es with 12 active filters and a non-current year, search host is at least 120px wide on one row", async () => {
	const { search, filtersBtn, monthBtn } =
		await mountWithFiltersAndOtherYear(390);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

	expect(filtersLabel(filtersBtn)).toMatch(/filtros.*12/i);
	expect(visibleToggleText(monthBtn)).toContain("2027");

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(searchRect.width).toBeGreaterThanOrEqual(120);
	expect(
		Math.abs(centerY(searchRect) - centerY(filtersRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(searchRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 320px in es with 12 active filters and a non-current year, search host is at least 140px wide", async () => {
	const { search, filtersBtn, monthBtn } =
		await mountWithFiltersAndOtherYear(320);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

	expect(filtersLabel(filtersBtn)).toMatch(/filtros.*12/i);
	expect(visibleToggleText(monthBtn)).toContain("2027");

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(searchRect.width).toBeGreaterThanOrEqual(140);
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 376px in es with 12 active filters and a non-current year, search host is at least 120px wide", async () => {
	const { search, filtersBtn, monthBtn } =
		await mountWithFiltersAndOtherYear(376);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

	expect(filtersLabel(filtersBtn)).toMatch(/filtros.*12/i);
	expect(visibleToggleText(monthBtn)).toContain("2027");

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(searchRect.width).toBeGreaterThanOrEqual(120);
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 377px in es with 12 active filters and a non-current year, search host is at least 120px wide", async () => {
	const { search, filtersBtn, monthBtn } =
		await mountWithFiltersAndOtherYear(377);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

	expect(filtersLabel(filtersBtn)).toMatch(/filtros.*12/i);
	expect(visibleToggleText(monthBtn)).toContain("2027");

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(searchRect.width).toBeGreaterThanOrEqual(120);
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 430px in es with 12 active filters and a non-current year, search host is at least 120px wide", async () => {
	const { search, filtersBtn, monthBtn } =
		await mountWithFiltersAndOtherYear(430);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

	expect(filtersLabel(filtersBtn)).toMatch(/filtros.*12/i);
	expect(visibleToggleText(monthBtn)).toContain("2027");

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();

	expect(searchRect.width).toBeGreaterThanOrEqual(120);
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});
