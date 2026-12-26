import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import { sortOptions } from "../../domain/sort-events.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;
const VIEW_KEY = "planu.events.view";
const SORT_KEY = "planu.events.sort";

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

type SelectHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

type RadioGroupHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

type DrawerHost = HTMLElement & {
	open: boolean;
	updateComplete?: Promise<unknown>;
};

type ExportHost = HTMLElement & {
	events: readonly StoredEvent[];
	updateComplete?: Promise<unknown>;
};

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-layout-b-${nextOwnerSeq}`;
}

function relativeDay(dayOffset: number, hour: number): Date {
	const now = new Date();
	return new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate() + dayOffset,
		hour,
		0,
		0,
		0,
	);
}

function makeEvent(
	id: string,
	ownerId: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent {
	return {
		id,
		title: `Event ${id}`,
		description: "",
		location: "",
		startDate: relativeDay(5, 18),
		endDate: relativeDay(5, 20),
		imageUrl: "",
		userId: ownerId,
		memberIds: [ownerId],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: [],
		createdAt: null,
		...overrides,
	};
}

function sampleEvents(ownerId: string): StoredEvent[] {
	return [
		makeEvent("ev-alpha", ownerId, {
			title: "MARKER_SEARCH_HU1000 Jazz night",
			location: "Courtyard Hall",
			tags: ["music", "outdoor"],
			startDate: relativeDay(3, 20),
			endDate: relativeDay(3, 22),
		}),
		makeEvent("ev-beta", ownerId, {
			title: "Board games evening",
			location: "Community Room",
			tags: ["indoor"],
			startDate: relativeDay(6, 19),
			endDate: relativeDay(6, 22),
		}),
		makeEvent("ev-gamma", ownerId, {
			title: "MARKER_RESIZE_HU1000 Ceramics workshop",
			location: "Old Quarter Studio",
			tags: ["craft", "weekend"],
			startDate: relativeDay(9, 10),
			endDate: relativeDay(9, 13),
		}),
	];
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
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	await filters?.updateComplete;
	await nextFrames();
	return view;
}

function getFilters(view: ViewProbe): HTMLElement | null {
	return view.shadowRoot?.querySelector("planu-event-filters") ?? null;
}

function getDrawer(view: ViewProbe): DrawerHost | null {
	return (
		getFilters(view)?.shadowRoot?.querySelector<DrawerHost>("wa-drawer") ?? null
	);
}

function getFiltersToggle(view: ViewProbe): HTMLElement | null {
	return (
		getFilters(view)?.shadowRoot?.querySelector<HTMLElement>(
			"wa-button.filters-toggle",
		) ?? null
	);
}

function getViewSelector(view: ViewProbe): RadioGroupHost | null {
	return (
		view.shadowRoot?.querySelector<RadioGroupHost>("wa-radio-group.views") ??
		null
	);
}

function getSortSelect(view: ViewProbe): SelectHost | null {
	return (
		view.shadowRoot?.querySelector<SelectHost>('wa-select[name="sort"]') ?? null
	);
}

function findSearch(view: ViewProbe): InputHost | null {
	const inView = view.shadowRoot?.querySelector<InputHost>(
		'wa-input[type="search"]',
	);
	if (inView) return inView;
	return (
		getFilters(view)?.shadowRoot?.querySelector<InputHost>(
			'wa-input[type="search"]',
		) ?? null
	);
}

function getActiveListing(view: ViewProbe): HTMLElement | null {
	return (
		view.shadowRoot?.querySelector<HTMLElement>(
			"planu-event-groups, planu-calendar-view, planu-agenda-view",
		) ?? null
	);
}

function countAcrossRoots(view: ViewProbe, selector: string): number {
	const filterRoot = getFilters(view)?.shadowRoot;
	return (
		(view.shadowRoot?.querySelectorAll(selector).length ?? 0) +
		(filterRoot?.querySelectorAll(selector).length ?? 0)
	);
}

function composedContains(
	container: Element,
	node: Element | null | undefined,
): boolean {
	let current: Node | null | undefined = node;
	while (current) {
		if (current === container) return true;
		if (current instanceof Element && current.assignedSlot) {
			current = current.assignedSlot;
			continue;
		}
		if (current.parentNode) {
			current = current.parentNode;
			continue;
		}
		if (current instanceof ShadowRoot) {
			current = current.host;
			continue;
		}
		break;
	}
	return false;
}

function findFilterRail(view: ViewProbe): HTMLElement | null {
	const filters = getFilters(view);
	const ownership = filters?.shadowRoot?.querySelector("wa-radio-group");
	const roots = [view.shadowRoot, filters?.shadowRoot].filter(
		(root): root is ShadowRoot => root !== null && root !== undefined,
	);
	for (const root of roots) {
		const regions = root.querySelectorAll<HTMLElement>(
			'aside, [role="complementary"], [role="region"]',
		);
		for (const region of regions) {
			if (region.querySelector("wa-drawer")) continue;
			if (ownership && composedContains(region, ownership)) return region;
		}
	}
	return null;
}

function findContentWrapper(
	view: ViewProbe,
	rail: Element,
	list: Element,
): HTMLElement {
	let current: Element | null = list;
	while (current && current !== view) {
		if (composedContains(current, rail)) return current as HTMLElement;
		current = current.parentElement;
	}
	return view;
}

function getViewRadios(group: RadioGroupHost): HTMLElement[] {
	return [...group.querySelectorAll<HTMLElement>("wa-radio")];
}

function listCardsCount(view: ViewProbe): number {
	const groups = view.shadowRoot?.querySelector("planu-event-groups");
	return groups?.shadowRoot?.querySelectorAll("planu-event-card").length ?? 0;
}

async function setSearch(view: ViewProbe, value: string): Promise<void> {
	const host = findSearch(view);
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

async function selectView(
	view: ViewProbe,
	mode: "list" | "calendar" | "agenda",
): Promise<void> {
	const group = getViewSelector(view);
	if (!group) throw new Error("View selector not found");
	await group.updateComplete;
	group.value = mode;
	group.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await view.updateComplete;
	const active = getActiveListing(view) as
		| (HTMLElement & { updateComplete?: Promise<unknown> })
		| null;
	await active?.updateComplete;
	await nextFrames();
}

async function selectSort(view: ViewProbe, value: string): Promise<void> {
	const select = getSortSelect(view);
	if (!select) throw new Error("Sort select not found");
	await select.updateComplete;
	select.value = value;
	select.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await view.updateComplete;
	await nextFrames();
}

async function openDrawer(view: ViewProbe): Promise<void> {
	const drawer = getDrawer(view);
	const toggle = getFiltersToggle(view);
	if (!drawer || !toggle) throw new Error("Drawer or toggle not found");
	const shown = new Promise((resolve) => {
		drawer.addEventListener("wa-after-show", resolve, { once: true });
	});
	toggle.click();
	await shown;
	await view.updateComplete;
}

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem(VIEW_KEY);
	localStorage.removeItem(SORT_KEY);
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("on desktop the view selector sits horizontally in a header row above the rail and list", async () => {
	for (const [width, height] of [
		[1024, 768],
		[1280, 800],
		[1440, 900],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(sampleEvents(ownerId), ownerId);

		const rail = findFilterRail(view);
		const views = getViewSelector(view);
		const search = findSearch(view);
		const sort = getSortSelect(view);
		const list = getActiveListing(view);

		expect(countAcrossRoots(view, "wa-radio-group.views"), `${width}px`).toBe(
			1,
		);
		expect(rail, `${width}px rail`).not.toBeNull();
		expect(views, `${width}px views`).not.toBeNull();
		expect(search, `${width}px search`).not.toBeNull();
		expect(sort, `${width}px sort`).not.toBeNull();
		expect(list, `${width}px list`).not.toBeNull();
		expect(getDrawer(view), `${width}px no drawer`).toBeNull();
		expect(views?.checkVisibility(), `${width}px views visible`).toBe(true);
		expect(
			composedContains(rail as Element, views),
			`${width}px views out of rail`,
		).toBe(false);

		const viewsRect = views?.getBoundingClientRect() as DOMRect;
		const railRect = rail?.getBoundingClientRect() as DOMRect;
		const searchRect = search?.getBoundingClientRect() as DOMRect;
		const sortRect = sort?.getBoundingClientRect() as DOMRect;
		const listRect = list?.getBoundingClientRect() as DOMRect;

		expect(viewsRect.bottom, `${width}px views above rail`).toBeLessThanOrEqual(
			railRect.top + 4,
		);
		expect(
			viewsRect.bottom,
			`${width}px views above search`,
		).toBeLessThanOrEqual(searchRect.top + 4);
		expect(viewsRect.bottom, `${width}px views above sort`).toBeLessThanOrEqual(
			sortRect.top + 4,
		);
		expect(viewsRect.bottom, `${width}px views above list`).toBeLessThanOrEqual(
			listRect.top + 4,
		);

		// Horizontal row of three view choices (list / calendar / agenda).
		const radios = getViewRadios(views as RadioGroupHost);
		expect(radios, `${width}px three view options`).toHaveLength(3);
		const [r0, r1, r2] = radios.map((r) => r.getBoundingClientRect()) as [
			DOMRect,
			DOMRect,
			DOMRect,
		];
		expect(
			Math.abs(r0.top - r2.top),
			`${width}px horizontal view options`,
		).toBeLessThanOrEqual(6);
		expect(r1.left, `${width}px option 2 right of 1`).toBeGreaterThan(r0.left);
		expect(r2.left, `${width}px option 3 right of 2`).toBeGreaterThan(r1.left);
	}
});

test("on desktop search and sort sit above list, calendar and agenda beside the rail", async () => {
	await setViewport(1280, 800);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);

	for (const mode of ["list", "calendar", "agenda"] as const) {
		await selectView(view, mode);
		const rail = findFilterRail(view);
		const views = getViewSelector(view);
		const search = findSearch(view);
		const sort = getSortSelect(view);
		const active = getActiveListing(view);

		expect(countAcrossRoots(view, 'wa-input[type="search"]'), mode).toBe(1);
		expect(countAcrossRoots(view, 'wa-select[name="sort"]'), mode).toBe(1);
		expect(rail, `${mode} rail`).not.toBeNull();
		expect(search, `${mode} search`).not.toBeNull();
		expect(sort, `${mode} sort`).not.toBeNull();
		expect(active, `${mode} active view`).not.toBeNull();
		expect(search?.checkVisibility(), `${mode} search visible`).toBe(true);
		expect(sort?.checkVisibility(), `${mode} sort visible`).toBe(true);

		expect(composedContains(rail as Element, search), `${mode} search`).toBe(
			false,
		);
		expect(composedContains(rail as Element, sort), `${mode} sort`).toBe(false);

		const railRect = rail?.getBoundingClientRect() as DOMRect;
		const viewsRect = views?.getBoundingClientRect() as DOMRect;
		const searchRect = search?.getBoundingClientRect() as DOMRect;
		const sortRect = sort?.getBoundingClientRect() as DOMRect;
		const activeRect = active?.getBoundingClientRect() as DOMRect;

		expect(
			searchRect.left,
			`${mode} search right of rail`,
		).toBeGreaterThanOrEqual(railRect.right - 2);
		expect(sortRect.left, `${mode} sort right of rail`).toBeGreaterThanOrEqual(
			railRect.right - 2,
		);
		expect(
			searchRect.bottom,
			`${mode} search above ${mode}`,
		).toBeLessThanOrEqual(activeRect.top + 4);
		expect(sortRect.bottom, `${mode} sort above ${mode}`).toBeLessThanOrEqual(
			activeRect.top + 4,
		);
		expect(viewsRect.bottom, `${mode} views above search`).toBeLessThanOrEqual(
			searchRect.top + 4,
		);
		expect(
			Math.abs(searchRect.top - sortRect.top),
			`${mode} search and sort aligned`,
		).toBeLessThanOrEqual(16);
		expect(
			sortRect.left,
			`${mode} sort right of search`,
		).toBeGreaterThanOrEqual(searchRect.right - 2);
	}

	// Filtering from the top bar updates both the listing and exported calendar.
	await selectView(view, "list");
	const exporter = view.shadowRoot?.querySelector<ExportHost>(
		'planu-calendar-export[mode="agenda"]',
	);
	expect(listCardsCount(view)).toBe(3);
	expect(exporter?.events).toHaveLength(3);

	await setSearch(view, "MARKER_SEARCH_HU1000");
	expect(listCardsCount(view)).toBe(1);
	expect(exporter?.events).toHaveLength(1);
});

test("below 1024px view selector, search and sort stay outside the drawer and above the list", async () => {
	for (const [width, height] of [
		[390, 844],
		[768, 900],
		[1023, 768],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(sampleEvents(ownerId), ownerId);

		const drawer = getDrawer(view);
		const views = getViewSelector(view);
		const search = findSearch(view);
		const sort = getSortSelect(view);
		const list = getActiveListing(view);
		const exporter = view.shadowRoot?.querySelector(
			'planu-calendar-export[mode="agenda"]',
		);

		expect(findFilterRail(view), `${width}px no rail`).toBeNull();
		expect(drawer, `${width}px drawer`).not.toBeNull();
		expect(drawer?.open, `${width}px drawer closed`).toBe(false);
		expect(getFiltersToggle(view)?.checkVisibility(), `${width}px toggle`).toBe(
			true,
		);
		expect(views?.checkVisibility(), `${width}px views visible`).toBe(true);
		expect(search?.checkVisibility(), `${width}px search visible`).toBe(true);
		expect(sort?.checkVisibility(), `${width}px sort visible`).toBe(true);

		expect(
			composedContains(drawer as Element, views),
			`${width}px views out of drawer`,
		).toBe(false);
		expect(
			composedContains(drawer as Element, search),
			`${width}px search out of drawer`,
		).toBe(false);
		expect(
			composedContains(drawer as Element, sort),
			`${width}px sort out of drawer`,
		).toBe(false);
		expect(
			composedContains(drawer as Element, exporter),
			`${width}px export stays in drawer`,
		).toBe(true);

		const viewsRect = views?.getBoundingClientRect() as DOMRect;
		const searchRect = search?.getBoundingClientRect() as DOMRect;
		const sortRect = sort?.getBoundingClientRect() as DOMRect;
		const listRect = list?.getBoundingClientRect() as DOMRect;

		expect(
			viewsRect.bottom,
			`${width}px views above search`,
		).toBeLessThanOrEqual(searchRect.top + 4);
		expect(viewsRect.bottom, `${width}px views above sort`).toBeLessThanOrEqual(
			sortRect.top + 4,
		);
		expect(
			searchRect.bottom,
			`${width}px search above list`,
		).toBeLessThanOrEqual(listRect.top + 4);
		expect(sortRect.bottom, `${width}px sort above list`).toBeLessThanOrEqual(
			listRect.top + 4,
		);

		expect(
			document.documentElement.scrollWidth,
			`${width}px no overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
});

test("on a 1920px viewport the content is capped at 1440px and centred", async () => {
	await setViewport(1920, 900);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);

	for (const mode of ["list", "calendar"] as const) {
		await selectView(view, mode);
		const rail = findFilterRail(view);
		const views = getViewSelector(view);
		const search = findSearch(view);
		const sort = getSortSelect(view);
		const active = getActiveListing(view);

		expect(rail, `${mode} rail`).not.toBeNull();
		expect(active, `${mode} active`).not.toBeNull();
		const wrapper = findContentWrapper(
			view,
			rail as Element,
			active as Element,
		);
		const wrapperRect = wrapper.getBoundingClientRect();
		const rightMargin = window.innerWidth - wrapperRect.right;

		expect(wrapperRect.width, `${mode} max width 1440`).toBeLessThanOrEqual(
			1444,
		);
		expect(wrapperRect.left, `${mode} centred left margin`).toBeGreaterThan(
			150,
		);
		expect(
			Math.abs(wrapperRect.left - rightMargin),
			`${mode} centred margins match`,
		).toBeLessThanOrEqual(8);

		const viewsRect = views?.getBoundingClientRect() as DOMRect;
		const searchRect = search?.getBoundingClientRect() as DOMRect;
		const sortRect = sort?.getBoundingClientRect() as DOMRect;
		expect(viewsRect.left, `${mode} views inside cap`).toBeGreaterThanOrEqual(
			wrapperRect.left - 4,
		);
		expect(viewsRect.right, `${mode} views inside cap`).toBeLessThanOrEqual(
			wrapperRect.right + 4,
		);
		expect(searchRect.left, `${mode} search inside cap`).toBeGreaterThanOrEqual(
			wrapperRect.left - 4,
		);
		expect(sortRect.right, `${mode} sort inside cap`).toBeLessThanOrEqual(
			wrapperRect.right + 4,
		);
	}
});

test("at 320px there is no horizontal overflow across list, calendar and agenda", async () => {
	await setViewport(320, 640);
	const ownerId = uniqueOwnerId();
	const events = [
		makeEvent("long-1", ownerId, {
			title: "Annual neighborhood music, food and outdoor cinema festival",
			location: "Cultural Center Auditorium, Main Plaza 42",
			tags: ["music", "outdoor", "cinema", "community"],
		}),
		makeEvent("long-2", ownerId, {
			title: "Short meetup",
			tags: ["culture"],
		}),
	];
	const view = await mountView(events, ownerId);

	for (const mode of ["list", "calendar", "agenda"] as const) {
		await selectView(view, mode);
		expect(
			document.documentElement.scrollWidth,
			`${mode} document overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(view.scrollWidth, `${mode} host overflow`).toBeLessThanOrEqual(
			view.clientWidth + 1,
		);

		const controls = [
			getViewSelector(view),
			findSearch(view),
			getSortSelect(view),
			getFiltersToggle(view),
		];
		for (const control of controls) {
			expect(control, `${mode} control present`).not.toBeNull();
			expect(control?.checkVisibility(), `${mode} control visible`).toBe(true);
			const rect = control?.getBoundingClientRect() as DOMRect;
			expect(rect.left, `${mode} control left`).toBeGreaterThanOrEqual(-1);
			expect(rect.right, `${mode} control right`).toBeLessThanOrEqual(321);
		}
	}
});

test("resizing across 1023px and 1024px preserves view, sort and search without duplicating controls", async () => {
	await setViewport(1023, 768);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);
	const initialSort = getSortSelect(view)?.value;
	const otherSort =
		sortOptions().find((option) => option.value !== initialSort)?.value ?? "";
	expect(otherSort).not.toBe("");

	await openDrawer(view);
	await selectView(view, "agenda");
	await selectSort(view, otherSort);
	await setSearch(view, "MARKER_RESIZE_HU1000");

	await setViewport(1024, 768);
	await vi.waitFor(() => {
		expect(findFilterRail(view)).not.toBeNull();
	});
	await nextFrames();

	expect(getDrawer(view)).toBeNull();
	expect(countAcrossRoots(view, "wa-radio-group.views")).toBe(1);
	expect(countAcrossRoots(view, 'wa-input[type="search"]')).toBe(1);
	expect(countAcrossRoots(view, 'wa-select[name="sort"]')).toBe(1);
	expect(countAcrossRoots(view, 'planu-calendar-export[mode="agenda"]')).toBe(
		1,
	);
	expect(getViewSelector(view)?.value).toBe("agenda");
	expect(getSortSelect(view)?.value).toBe(otherSort);
	expect(findSearch(view)?.value).toBe("MARKER_RESIZE_HU1000");
	expect(
		composedContains(findFilterRail(view) as Element, getViewSelector(view)),
	).toBe(false);
	expect(
		composedContains(findFilterRail(view) as Element, findSearch(view)),
	).toBe(false);
	expect(
		composedContains(findFilterRail(view) as Element, getSortSelect(view)),
	).toBe(false);

	await setViewport(1023, 768);
	await vi.waitFor(() => {
		expect(getDrawer(view)).not.toBeNull();
	});
	await nextFrames();

	expect(findFilterRail(view)).toBeNull();
	expect(getDrawer(view)?.open).toBe(false);
	expect(countAcrossRoots(view, "wa-radio-group.views")).toBe(1);
	expect(countAcrossRoots(view, 'wa-input[type="search"]')).toBe(1);
	expect(countAcrossRoots(view, 'wa-select[name="sort"]')).toBe(1);
	expect(getViewSelector(view)?.value).toBe("agenda");
	expect(getSortSelect(view)?.value).toBe(otherSort);
	expect(findSearch(view)?.value).toBe("MARKER_RESIZE_HU1000");
});
