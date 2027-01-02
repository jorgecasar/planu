import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import axe from "axe-core";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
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

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-hu1457-${nextOwnerSeq}`;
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
		tags: ["music"],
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

async function mountView(
	events: StoredEvent[],
	ownerId = uniqueOwnerId(),
): Promise<ViewProbe> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.user = { uid: ownerId };
	view.eventsSnapshot = { status: "ready", events };
	document.body.append(view);
	await view.updateComplete;
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete?: Promise<unknown> })
		| null;
	const menu = getMonthMenu(view);
	await filters?.updateComplete;
	await menu?.updateComplete;
	await nextFrames();
	return view;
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

function getClearButton(view: ViewProbe): HTMLElement | null {
	return (
		getFilters(view)?.shadowRoot?.querySelector<HTMLElement>(
			"wa-button.clear",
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

function getListing(view: ViewProbe): HTMLElement | null {
	return (
		view.shadowRoot?.querySelector<HTMLElement>("planu-event-groups") ?? null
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

function accessibleName(node: Element): string {
	axe.setup(document.body);
	try {
		return axe.commons.text.accessibleText(node).replace(/\s+/g, " ").trim();
	} finally {
		axe.teardown();
	}
}

async function setSearch(view: ViewProbe, value: string): Promise<void> {
	const host = getSearch(view);
	if (!host) throw new Error("Search input not found");
	await host.updateComplete;
	const native = host.shadowRoot?.querySelector("input");
	if (native) {
		native.value = value;
		native.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	} else {
		host.value = value;
		host.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	}
	await host.updateComplete;
	await view.updateComplete;
	await nextFrames();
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

afterEach(async () => {
	document.body.replaceChildren();
	document.documentElement.classList.remove("wa-dark");
	document.documentElement.classList.add("wa-light");
	window.scrollTo(0, 0);
	await setViewport(INITIAL_VIEWPORT.width, INITIAL_VIEWPORT.height);
});

test("at 390px the search field, filters button and month button share one row above the list without overlap", async () => {
	await setViewport(390, 844);
	const ownerId = uniqueOwnerId();
	const view = await mountView([makeEvent("ev-1", ownerId)], ownerId);

	const filters = getFilters(view);
	const menu = getMonthMenu(view);
	const search = getSearch(view);
	const filtersBtn = getFiltersToggle(view);
	const monthBtn = getMonthToggle(view);
	const list = getListing(view);

	expect(filters).not.toBeNull();
	expect(menu).not.toBeNull();
	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	expect(list).not.toBeNull();
	if (!filters || !menu || !search || !filtersBtn || !monthBtn || !list) return;

	// Decoupling: month button stays inside planu-month-menu, not planu-event-filters.
	expect(filters.shadowRoot?.contains(monthBtn)).toBe(false);
	expect(menu.shadowRoot?.contains(monthBtn)).toBe(true);

	expect(search.checkVisibility()).toBe(true);
	expect(filtersBtn.checkVisibility()).toBe(true);
	expect(monthBtn.checkVisibility()).toBe(true);

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();
	const listRect = list.getBoundingClientRect();

	// Single horizontal band: aligned centers within 8px.
	expect(
		Math.abs(centerY(searchRect) - centerY(filtersRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(searchRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(filtersRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);

	// Zero pairwise intersection.
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);

	// Visual left-to-right order matches DOM order: search -> filters -> month.
	expect(searchRect.left).toBeLessThan(filtersRect.left);
	expect(filtersRect.left).toBeLessThan(monthRect.left);

	// All three stay inside [0, 390] and above the list.
	for (const rect of [searchRect, filtersRect, monthRect]) {
		expect(rect.left).toBeGreaterThanOrEqual(-1);
		expect(rect.right).toBeLessThanOrEqual(391);
		expect(rect.bottom).toBeLessThanOrEqual(listRect.top + 4);
	}

	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 390px an active search with zero matches keeps the top row aligned and Clear filters reachable without overlap", async () => {
	await setViewport(390, 844);
	const ownerId = uniqueOwnerId();
	const view = await mountView([makeEvent("ev-1", ownerId)], ownerId);

	await setSearch(view, "MARKER_NOMATCH_HU1457");

	const search = getSearch(view);
	const filtersBtn = getFiltersToggle(view);
	const monthBtn = getMonthToggle(view);
	const clearBtn = getClearButton(view);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	expect(clearBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn || !clearBtn) return;

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();
	const clearRect = clearBtn.getBoundingClientRect();

	expect(
		Math.abs(centerY(searchRect) - centerY(filtersRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(searchRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);

	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);

	expect(rectsOverlap(clearRect, searchRect)).toBe(false);
	expect(rectsOverlap(clearRect, filtersRect)).toBe(false);
	expect(rectsOverlap(clearRect, monthRect)).toBe(false);

	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 320px with zero active filters, search, filters and month share one row without overlap or horizontal scroll", async () => {
	await setViewport(320, 640);
	const ownerId = uniqueOwnerId();
	const view = await mountView([makeEvent("ev-1", ownerId)], ownerId);

	const search = getSearch(view);
	const filtersBtn = getFiltersToggle(view);
	const monthBtn = getMonthToggle(view);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn) return;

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
	expect(accessibleName(filtersBtn)).toMatch(/filters/i);
});

test("at 320px with a 2-digit filter counter, non-current year and active search, nothing overlaps or scrolls sideways and the year stays visible", async () => {
	await setViewport(320, 640);
	const ownerId = uniqueOwnerId();
	const twelveTags = Array.from(
		{ length: 12 },
		(_, index) => `tag-${String(index + 1).padStart(2, "0")}`,
	);
	const view = await mountView(
		[makeEvent("ev-1", ownerId, { tags: twelveTags })],
		ownerId,
	);

	const menu = getMonthMenu(view);
	expect(menu).not.toBeNull();
	if (!menu) return;

	menu.today = new Date(2026, 8, 15, 12, 0, 0, 0);
	await menu.updateComplete;
	const calendar = menu.shadowRoot?.querySelector("planu-month-calendar");
	calendar?.dispatchEvent(
		new CustomEvent("planu-month-changed", {
			detail: new Date(2027, 8, 1),
		}),
	);
	await menu.updateComplete;

	await selectTags(view, twelveTags);
	await setSearch(view, "MARKER_LONG_SEARCH_HU1457");

	const search = getSearch(view);
	const filtersBtn = getFiltersToggle(view);
	const monthBtn = getMonthToggle(view);
	const clearBtn = getClearButton(view);

	expect(search).not.toBeNull();
	expect(filtersBtn).not.toBeNull();
	expect(monthBtn).not.toBeNull();
	expect(clearBtn).not.toBeNull();
	if (!search || !filtersBtn || !monthBtn || !clearBtn) return;

	const searchRect = search.getBoundingClientRect();
	const filtersRect = filtersBtn.getBoundingClientRect();
	const monthRect = monthBtn.getBoundingClientRect();
	const clearRect = clearBtn.getBoundingClientRect();

	// Single row: all three centers within 8px.
	expect(
		Math.abs(centerY(searchRect) - centerY(filtersRect)),
	).toBeLessThanOrEqual(8);
	expect(
		Math.abs(centerY(searchRect) - centerY(monthRect)),
	).toBeLessThanOrEqual(8);

	// Zero pairwise intersection.
	expect(rectsOverlap(searchRect, filtersRect)).toBe(false);
	expect(rectsOverlap(searchRect, monthRect)).toBe(false);
	expect(rectsOverlap(filtersRect, monthRect)).toBe(false);
	expect(rectsOverlap(clearRect, searchRect)).toBe(false);
	expect(rectsOverlap(clearRect, filtersRect)).toBe(false);
	expect(rectsOverlap(clearRect, monthRect)).toBe(false);

	// Everything stays within [0, 320] with no horizontal scroll.
	for (const rect of [searchRect, filtersRect, monthRect, clearRect]) {
		expect(rect.left).toBeGreaterThanOrEqual(-1);
		expect(rect.right).toBeLessThanOrEqual(321);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);

	// Year is never dropped at 320px when the month is not in today's year.
	expect(visibleToggleText(monthBtn)).toContain("2027");

	// Filters button keeps its localized accessible name with the 2-digit count.
	expect(accessibleName(filtersBtn)).toMatch(/filters.*12/i);

	// Opening the month panel at 320px stays within viewport bounds.
	monthBtn.click();
	await menu.updateComplete;
	await nextFrames();
	const panelRect = menu.getBoundingClientRect();
	expect(panelRect.left).toBeGreaterThanOrEqual(-1);
	expect(panelRect.right).toBeLessThanOrEqual(321);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("at 390px and 320px the mobile header row has no axe violations in light and dark themes", async () => {
	for (const theme of ["wa-light", "wa-dark"] as const) {
		document.documentElement.classList.remove("wa-light", "wa-dark");
		document.documentElement.classList.add(theme);

		for (const width of [390, 320]) {
			document.body.replaceChildren();
			await setViewport(width, 640);
			const ownerId = uniqueOwnerId();
			const view = await mountView([makeEvent("ev-1", ownerId)], ownerId);

			const search = getSearch(view);
			const filtersBtn = getFiltersToggle(view);
			const monthBtn = getMonthToggle(view);
			expect(search).not.toBeNull();
			expect(filtersBtn).not.toBeNull();
			expect(monthBtn).not.toBeNull();
			if (!search || !filtersBtn || !monthBtn) return;

			expect(
				Math.abs(
					centerY(search.getBoundingClientRect()) -
						centerY(monthBtn.getBoundingClientRect()),
				),
				`${theme} ${width}px single row`,
			).toBeLessThanOrEqual(8);

			const results = await axe.run(view, {
				runOnly: {
					type: "tag",
					values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
				},
			});
			expect(
				results.violations.map((v) => v.id),
				`${theme} ${width}px axe violations`,
			).toEqual([]);
		}
	}
});
