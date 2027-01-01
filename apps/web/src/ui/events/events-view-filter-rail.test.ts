import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

const USER_ID = "u-rail-base";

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
	value: string;
	checked: boolean;
	updateComplete?: Promise<unknown>;
};

type DrawerHost = HTMLElement & {
	open: boolean;
	updateComplete?: Promise<unknown>;
};

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `${USER_ID}-${nextOwnerSeq}`;
}

function futureDate(daysAhead: number, hour: number): Date {
	const date = new Date();
	date.setDate(date.getDate() + daysAhead);
	date.setHours(hour, 0, 0, 0);
	return date;
}

function isoDay(date: Date): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

const CROSS_FROM_DAY = isoDay(futureDate(20, 9));
const BACK_TO_DAY = isoDay(futureDate(40, 12));

function makeEvent(
	id: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent {
	return {
		id,
		title: `Event ${id}`,
		description: "",
		location: "",
		startDate: futureDate(20, 18),
		endDate: futureDate(20, 20),
		imageUrl: "",
		userId: USER_ID,
		memberIds: [USER_ID],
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
		makeEvent("owned-match", {
			title: "MARKER_SEARCH_HU978 jazz night",
			userId: ownerId,
			memberIds: [ownerId],
			tags: ["music", "outdoor"],
			startDate: futureDate(20, 19),
			endDate: futureDate(20, 21),
		}),
		makeEvent("owned-other", {
			title: "Board games evening",
			userId: ownerId,
			memberIds: [ownerId],
			tags: ["indoor"],
			startDate: futureDate(30, 19),
			endDate: futureDate(30, 22),
		}),
		makeEvent("shared-match", {
			title: "MARKER_BACK_HU978 rooftop picnic",
			userId: "other-user",
			memberIds: [ownerId, "other-user"],
			roles: { [ownerId]: "viewer" },
			tags: ["outdoor"],
			startDate: futureDate(40, 12),
			endDate: futureDate(40, 15),
		}),
		makeEvent("cross-match", {
			title: "MARKER_CROSS_HU978 morning hike",
			userId: ownerId,
			memberIds: [ownerId],
			tags: ["music"],
			startDate: futureDate(20, 9),
			endDate: futureDate(20, 12),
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
	const filters = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("planu-event-filters");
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

function accessibleName(el: Element): string {
	const label = el.getAttribute("aria-label")?.trim();
	if (label) return label;
	const ids = el.getAttribute("aria-labelledby")?.trim().split(/\s+/) ?? [];
	const root = el.getRootNode() as ShadowRoot | Document;
	return ids
		.map((id) => root.getElementById?.(id)?.textContent?.trim() ?? "")
		.filter(Boolean)
		.join(" ");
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

function findFilterRail(view: ViewProbe): HTMLElement | null {
	const roots = [view.shadowRoot, getFilters(view)?.shadowRoot].filter(
		(root): root is ShadowRoot => root !== null && root !== undefined,
	);
	for (const root of roots) {
		const regions = root.querySelectorAll<HTMLElement>(
			'aside, [role="complementary"], [role="region"]',
		);
		for (const region of regions) {
			if (region.querySelector("wa-drawer")) continue;
			const filters = getFilters(view);
			const hasOwnership =
				filters?.shadowRoot?.querySelector("wa-radio-group") != null &&
				composedContains(
					region,
					filters.shadowRoot.querySelector("wa-radio-group"),
				);
			if (hasOwnership) return region;
		}
	}
	return null;
}

function ancestorChainWithinView(el: Element, view: ViewProbe): HTMLElement[] {
	const chain: HTMLElement[] = [];
	let current: Node | null | undefined = el;
	while (current && current !== view) {
		if (current instanceof HTMLElement) chain.push(current);
		if (current.parentNode) {
			current = current.parentNode;
		} else if (current instanceof ShadowRoot) {
			current = current.host;
		} else {
			break;
		}
	}
	return chain;
}

function insideHorizontalBounds(
	outer: DOMRect,
	inner: DOMRect | undefined,
): boolean {
	if (!inner || inner.width === 0) return false;
	return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
}

function controlCounts(view: ViewProbe): Record<string, number> {
	const filterRoot = getFilters(view)?.shadowRoot;
	const viewRoot = view.shadowRoot;
	const countAcrossRoots = (selector: string): number =>
		(viewRoot?.querySelectorAll(selector).length ?? 0) +
		(filterRoot?.querySelectorAll(selector).length ?? 0);
	return {
		search: countAcrossRoots('wa-input[type="search"]'),
		ownership: filterRoot?.querySelectorAll("wa-radio-group").length ?? 0,
		from: filterRoot?.querySelectorAll('wa-input[name="from"]').length ?? 0,
		fromTime:
			filterRoot?.querySelectorAll('wa-input[name="fromTime"]').length ?? 0,
		to: filterRoot?.querySelectorAll('wa-input[name="to"]').length ?? 0,
		toTime: filterRoot?.querySelectorAll('wa-input[name="toTime"]').length ?? 0,
		tagGroup: filterRoot?.querySelectorAll("wa-checkbox-group").length ?? 0,
		musicTag:
			filterRoot?.querySelectorAll('wa-checkbox[value="music"]').length ?? 0,
		sort: countAcrossRoots('wa-select[name="sort"]'),
		exporter: countAcrossRoots('planu-calendar-export[mode="agenda"]'),
	};
}

function listCardsCount(view: ViewProbe): number {
	const groups = view.shadowRoot?.querySelector("planu-event-groups");
	return groups?.shadowRoot?.querySelectorAll("planu-event-card").length ?? 0;
}

async function setSearch(view: ViewProbe, value: string): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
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
	await filters?.updateComplete;
	await view.updateComplete;
}

function findClearButton(view: ViewProbe): HTMLElement | null {
	return (
		view.shadowRoot?.querySelector<HTMLElement>("wa-button.clear") ??
		getFilters(view)?.shadowRoot?.querySelector<HTMLElement>(
			"wa-button.clear",
		) ??
		null
	);
}

/** The date fields only exist once «Choose dates» is pressed (HU-1342). */
async function chooseDates(view: ViewProbe): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	const button = [
		...(filters?.shadowRoot?.querySelectorAll<HTMLButtonElement>(
			'[role="group"] button',
		) ?? []),
	].find((each) => each.textContent?.trim() === "Choose dates");
	if (!button) throw new Error("Choose dates button not found");
	if (button.getAttribute("aria-pressed") !== "true") button.click();
	await filters?.updateComplete;
}

async function setDateInput(
	view: ViewProbe,
	name: string,
	value: string,
): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	const host = filters?.shadowRoot?.querySelector<InputHost>(
		`wa-input[name="${name}"]`,
	);
	if (!host) throw new Error(`Date input "${name}" not found`);
	await host.updateComplete;
	host.value = value;
	host.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await host.updateComplete;
	await filters?.updateComplete;
	await view.updateComplete;
}

async function setOwnership(
	view: ViewProbe,
	value: "all" | "mine" | "shared",
): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	const group = filters?.shadowRoot?.querySelector<
		HTMLElement & { value: string; updateComplete?: Promise<unknown> }
	>("wa-radio-group");
	if (!group) throw new Error("Ownership radio group not found");
	await group.updateComplete;
	group.value = value;
	group.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await settle();
	await filters?.updateComplete;
	await view.updateComplete;
}

async function toggleTag(view: ViewProbe, tag: string): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	const host = filters?.shadowRoot?.querySelector<CheckboxHost>(
		`wa-checkbox[value="${tag}"]`,
	);
	if (!host) throw new Error(`Tag checkbox "${tag}" not found`);
	await host.updateComplete;
	host.shadowRoot?.querySelector("input")?.click();
	await settle();
	await filters?.updateComplete;
	await view.updateComplete;
}

function isTagChecked(view: ViewProbe, tag: string): boolean | undefined {
	return getFilters(view)
		?.shadowRoot?.querySelector<CheckboxHost>(`wa-checkbox[value="${tag}"]`)
		?.shadowRoot?.querySelector("input")?.checked;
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

async function waitForViewUpdate(view: ViewProbe): Promise<void> {
	const filters = getFilters(view) as
		| (HTMLElement & { updateComplete: Promise<unknown> })
		| null;
	await view.updateComplete;
	await filters?.updateComplete;
	await nextFrames();
}

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem("planu.events.view");
	localStorage.removeItem("planu.events.sort");
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("at 1024px the left rail is a labelled region with filters inline and no export, while search sits outside it", async () => {
	await setViewport(1024, 768);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);
	const filters = getFilters(view);

	const rail = findFilterRail(view);
	expect(rail).not.toBeNull();
	expect(rail?.checkVisibility()).toBe(true);
	expect(accessibleName(rail as Element).length).toBeGreaterThan(0);

	const railRect = rail?.getBoundingClientRect() as DOMRect;
	expect(railRect.width).toBeGreaterThanOrEqual(210);
	expect(railRect.width).toBeLessThanOrEqual(270);

	expect(getDrawer(view)).toBeNull();
	expect(getFiltersToggle(view)).toBeNull();
	expect(
		view.shadowRoot?.querySelector('planu-calendar-export[mode="agenda"]'),
	).toBeNull();

	await chooseDates(view);
	const railControls = [
		filters?.shadowRoot?.querySelector("wa-radio-group"),
		filters?.shadowRoot?.querySelector('wa-input[name="from"]'),
		filters?.shadowRoot?.querySelector('wa-input[name="fromTime"]'),
		filters?.shadowRoot?.querySelector('wa-input[name="to"]'),
		filters?.shadowRoot?.querySelector('wa-input[name="toTime"]'),
		filters?.shadowRoot?.querySelector("wa-checkbox-group"),
	];

	for (const control of railControls) {
		expect(control).not.toBeNull();
		expect(composedContains(rail as Element, control)).toBe(true);
		expect(control?.checkVisibility()).toBe(true);
		expect(
			insideHorizontalBounds(railRect, control?.getBoundingClientRect()),
		).toBe(true);
	}

	const outsideControls = [findSearch(view)];
	for (const control of outsideControls) {
		expect(control).not.toBeNull();
		expect(control?.checkVisibility()).toBe(true);
		expect(composedContains(rail as Element, control)).toBe(false);
	}
	expect(view.shadowRoot?.querySelector('wa-select[name="sort"]')).toBeNull();
});

test("from 1024px the listing renders to the right of the left rail", async () => {
	for (const [width, height] of [
		[1024, 768],
		[1280, 800],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(sampleEvents(ownerId), ownerId);

		const rail = findFilterRail(view);
		const list = view.shadowRoot?.querySelector("planu-event-groups");
		expect(rail).not.toBeNull();
		expect(list).not.toBeNull();

		const railRect = rail?.getBoundingClientRect() as DOMRect;
		const listRect = list?.getBoundingClientRect() as DOMRect;
		expect(listRect.width).toBeGreaterThan(0);
		expect(railRect.left).toBeLessThan(listRect.left);
		expect(listRect.left).toBeGreaterThanOrEqual(railRect.right - 1);
	}
});

test("at 1024px inline filters update the list and Clear filters resets them", async () => {
	await setViewport(1024, 768);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);

	expect(
		view.shadowRoot?.querySelector('planu-calendar-export[mode="agenda"]'),
	).toBeNull();
	expect(listCardsCount(view)).toBe(4);

	await setSearch(view, "MARKER_SEARCH_HU978");
	expect(listCardsCount(view)).toBe(1);

	const clearBtn = findClearButton(view);
	expect(clearBtn).not.toBeNull();
	expect(clearBtn?.checkVisibility()).toBe(true);

	clearBtn?.click();
	await settle();
	await waitForViewUpdate(view);

	expect(listCardsCount(view)).toBe(4);
	expect(findClearButton(view)).toBeNull();
});

test("at 1024px the rail stays sticky while scrolling and scrolls independently when taller than the viewport", async () => {
	await setViewport(1024, 520);
	const ownerId = uniqueOwnerId();
	const manyTags = Array.from({ length: 16 }, (_, i) => `tag-${i + 1}`);
	const events = Array.from({ length: 16 }, (_, i) =>
		makeEvent(`scroll-${i}`, {
			title: `Scrollable event ${i + 1}`,
			userId: ownerId,
			memberIds: [ownerId],
			tags: i === 0 ? manyTags : [`tag-${(i % 16) + 1}`],
			startDate: futureDate(20 + i, 18),
			endDate: futureDate(20 + i, 20),
		}),
	);
	const view = await mountView(events, ownerId);
	const rail = findFilterRail(view);
	expect(rail).not.toBeNull();

	const chain = ancestorChainWithinView(rail as Element, view);
	const stickyEl = chain.find(
		(el) => getComputedStyle(el).position === "sticky",
	);
	expect(stickyEl).toBeDefined();

	const scrollableEl = chain.find((el) => {
		const { overflowY } = getComputedStyle(el);
		return overflowY === "auto" || overflowY === "scroll";
	});
	expect(scrollableEl).toBeDefined();
	expect(scrollableEl?.scrollHeight ?? 0).toBeGreaterThan(
		scrollableEl?.clientHeight ?? 0,
	);
	expect(
		scrollableEl?.clientHeight ?? Number.POSITIVE_INFINITY,
	).toBeLessThanOrEqual(window.innerHeight + 1);

	expect(document.documentElement.scrollHeight).toBeGreaterThan(
		window.innerHeight + 300,
	);
	window.scrollTo(0, 400);
	await nextFrames();

	const railRectAfterScroll = rail?.getBoundingClientRect() as DOMRect;
	expect(window.scrollY).toBeGreaterThanOrEqual(300);
	expect(railRectAfterScroll.top).toBeGreaterThanOrEqual(-1);
	expect(railRectAfterScroll.top).toBeLessThan(window.innerHeight / 2);
	expect(railRectAfterScroll.bottom).toBeGreaterThan(0);
});

test("below 1024px filters stay in the drawer with no left rail", async () => {
	for (const [width, height] of [
		[1023, 768],
		[390, 844],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(sampleEvents(ownerId), ownerId);
		const filters = getFilters(view);
		const drawer = getDrawer(view);
		const toggle = getFiltersToggle(view);
		const search = findSearch(view);
		const sort = view.shadowRoot?.querySelector('wa-select[name="sort"]');
		const exporter = view.shadowRoot?.querySelector(
			'planu-calendar-export[mode="agenda"]',
		);

		expect(findFilterRail(view)).toBeNull();
		expect(drawer).not.toBeNull();
		expect(drawer?.open).toBe(false);
		expect(toggle).not.toBeNull();
		expect(toggle?.checkVisibility()).toBe(true);
		expect(search?.checkVisibility()).toBe(true);
		expect(sort).toBeNull();
		expect(composedContains(drawer as Element, search)).toBe(false);

		await chooseDates(view);
		expect(
			drawer?.contains(
				filters?.shadowRoot?.querySelector("wa-radio-group") ?? null,
			),
		).toBe(true);
		expect(
			drawer?.contains(
				filters?.shadowRoot?.querySelector('wa-input[name="from"]') ?? null,
			),
		).toBe(true);
		expect(
			drawer?.contains(
				filters?.shadowRoot?.querySelector("wa-checkbox-group") ?? null,
			),
		).toBe(true);
		expect(exporter).toBeNull();

		await openDrawer(view);
		expect(drawer?.open).toBe(true);
	}
});

test("crossing from 1023px to 1024px preserves filter values, closes an open drawer, and never duplicates controls", async () => {
	await setViewport(1023, 768);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);

	await openDrawer(view);
	expect(getDrawer(view)?.open).toBe(true);

	await setSearch(view, "MARKER_CROSS_HU978");
	await setOwnership(view, "mine");
	await chooseDates(view);
	await setDateInput(view, "from", CROSS_FROM_DAY);
	await setDateInput(view, "to", CROSS_FROM_DAY);
	await toggleTag(view, "music");

	await setViewport(1024, 768);
	await vi.waitFor(() => {
		expect(findFilterRail(view)).not.toBeNull();
	});
	await waitForViewUpdate(view);

	expect(getDrawer(view)).toBeNull();
	expect(getFiltersToggle(view)).toBeNull();
	expect(controlCounts(view)).toEqual({
		search: 1,
		ownership: 1,
		from: 1,
		fromTime: 1,
		to: 1,
		toTime: 1,
		tagGroup: 1,
		musicTag: 1,
		sort: 0,
		exporter: 0,
	});

	const filters = getFilters(view);
	expect(findSearch(view)?.value).toBe("MARKER_CROSS_HU978");
	expect(
		filters?.shadowRoot?.querySelector<InputHost>("wa-radio-group")?.value,
	).toBe("mine");
	expect(
		filters?.shadowRoot?.querySelector<InputHost>('wa-input[name="from"]')
			?.value,
	).toBe(CROSS_FROM_DAY);
	expect(
		filters?.shadowRoot?.querySelector<InputHost>('wa-input[name="to"]')?.value,
	).toBe(CROSS_FROM_DAY);
	expect(isTagChecked(view, "music")).toBe(true);
	expect(listCardsCount(view)).toBe(1);

	// Going back below 1024px must keep the previously open drawer closed.
	await setViewport(1023, 768);
	await vi.waitFor(() => {
		expect(getDrawer(view)).not.toBeNull();
	});
	await waitForViewUpdate(view);
	expect(getDrawer(view)?.open).toBe(false);
});

test("crossing from 1024px to 1023px preserves filter values, renders a closed drawer, and never duplicates controls", async () => {
	await setViewport(1024, 768);
	const ownerId = uniqueOwnerId();
	const view = await mountView(sampleEvents(ownerId), ownerId);
	expect(findFilterRail(view)).not.toBeNull();

	await setSearch(view, "MARKER_BACK_HU978");
	await setOwnership(view, "shared");
	await chooseDates(view);
	await setDateInput(view, "from", BACK_TO_DAY);
	await setDateInput(view, "to", BACK_TO_DAY);
	await toggleTag(view, "outdoor");
	expect(listCardsCount(view)).toBe(1);

	await setViewport(1023, 768);
	await vi.waitFor(() => {
		expect(getDrawer(view)).not.toBeNull();
	});
	await waitForViewUpdate(view);

	expect(findFilterRail(view)).toBeNull();
	expect(getDrawer(view)?.open).toBe(false);
	expect(getFiltersToggle(view)?.checkVisibility()).toBe(true);
	expect(getFiltersToggle(view)?.textContent?.trim()).toBe("Filters (4)");
	expect(controlCounts(view)).toEqual({
		search: 1,
		ownership: 1,
		from: 1,
		fromTime: 1,
		to: 1,
		toTime: 1,
		tagGroup: 1,
		musicTag: 1,
		sort: 0,
		exporter: 0,
	});

	const filters = getFilters(view);
	expect(findSearch(view)?.value).toBe("MARKER_BACK_HU978");
	expect(
		filters?.shadowRoot?.querySelector<InputHost>("wa-radio-group")?.value,
	).toBe("shared");
	expect(
		filters?.shadowRoot?.querySelector<InputHost>('wa-input[name="from"]')
			?.value,
	).toBe(BACK_TO_DAY);
	expect(
		filters?.shadowRoot?.querySelector<InputHost>('wa-input[name="to"]')?.value,
	).toBe(BACK_TO_DAY);
	expect(isTagChecked(view, "outdoor")).toBe(true);
	expect(listCardsCount(view)).toBe(1);
});

test("no horizontal overflow at 320px or 1024px", async () => {
	for (const [width, height] of [
		[320, 640],
		[1024, 768],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const events = [
			makeEvent("long-1", {
				title: "Annual neighborhood music, food and outdoor cinema festival",
				location: "Cultural Center Auditorium, Main Plaza 42",
				userId: ownerId,
				memberIds: [ownerId],
				tags: ["music", "outdoor", "cinema", "community", "weekend"],
			}),
			makeEvent("long-2", {
				title: "Short event",
				userId: ownerId,
				memberIds: [ownerId],
				tags: ["culture"],
			}),
		];
		const view = await mountView(events, ownerId);

		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
			document.documentElement.clientWidth,
		);
		expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth + 1);
	}
});
