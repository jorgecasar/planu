import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import type { NavigateRequest } from "../navigation.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;
const VIEW_KEY = "planu.events.view";

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-month-dd-${nextOwnerSeq}`;
}

function localNoon(year: number, monthIndex: number, day: number): Date {
	return new Date(year, monthIndex, day, 12, 0, 0, 0);
}

function dayKey(date: Date): number {
	return (
		date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
	);
}

function isoDate(date: Date): string {
	const year = String(date.getFullYear());
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function monthNameEs(date: Date): string {
	return new Intl.DateTimeFormat("es", { month: "long" })
		.format(date)
		.toLowerCase();
}

function pickDistinctDays(today: Date): {
	busyDate: Date;
	emptyDate1: Date;
	emptyDate2: Date;
	adjacentDate: Date;
	adjacentKey: "ArrowRight" | "ArrowLeft";
	nextMonthDate: Date;
} {
	const year = today.getFullYear();
	const month = today.getMonth();
	const todayNum = today.getDate();
	const step = todayNum < 28 ? 1 : -1;
	const adjacentNum = todayNum + step;
	const candidates = [5, 10, 15, 20, 25].filter(
		(day) => day !== todayNum && day !== adjacentNum,
	);
	const [busyNum = 10, emptyNum1 = 15, emptyNum2 = 20] = candidates;
	return {
		busyDate: localNoon(year, month, busyNum),
		emptyDate1: localNoon(year, month, emptyNum1),
		emptyDate2: localNoon(year, month, emptyNum2),
		adjacentDate: localNoon(year, month, adjacentNum),
		adjacentKey: step === 1 ? "ArrowRight" : "ArrowLeft",
		nextMonthDate: localNoon(year, month + 1, 12),
	};
}

function makeEvent(
	id: string,
	ownerId: string,
	date: Date,
	title: string,
): StoredEvent {
	const start = new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
		18,
		0,
		0,
		0,
	);
	const end = new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
		20,
		0,
		0,
		0,
	);
	return {
		id,
		title,
		description: "",
		location: "",
		startDate: start,
		endDate: end,
		imageUrl: "",
		userId: ownerId,
		memberIds: [ownerId],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: [],
		createdAt: null,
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

async function flushTree(root: ParentNode): Promise<void> {
	const visit = async (node: ParentNode): Promise<void> => {
		for (const el of node.querySelectorAll("*")) {
			const maybeLit = el as HTMLElement & {
				updateComplete?: Promise<unknown>;
			};
			if (maybeLit.updateComplete) await maybeLit.updateComplete;
			if (el.shadowRoot) await visit(el.shadowRoot);
		}
	};
	await visit(root);
	await nextFrames();
}

function queryDeepAll<E extends Element = Element>(
	root: ParentNode,
	selector: string,
	skipTag?: string,
): E[] {
	const results: E[] = [];
	const visit = (node: ParentNode): void => {
		for (const el of node.querySelectorAll<E>(selector)) {
			results.push(el);
		}
		for (const el of node.querySelectorAll("*")) {
			if (skipTag && el.localName === skipTag) continue;
			if (el.shadowRoot) visit(el.shadowRoot);
		}
	};
	visit(root);
	return results;
}

function normalizedText(el: Element): string {
	return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

function accessibleLabel(el: Element): string {
	const parts = [
		el.getAttribute("aria-label"),
		el.getAttribute("title"),
		el.getAttribute("label"),
		normalizedText(el),
	].filter((part): part is string => Boolean(part?.trim()));
	return parts.join(" ").toLowerCase();
}

function readExpanded(el: Element): string | null {
	return (
		el.getAttribute("aria-expanded") ??
		el.shadowRoot?.querySelector("button")?.getAttribute("aria-expanded") ??
		null
	);
}

function findMonthToggle(
	view: ViewProbe,
	expectedMonth: string,
): HTMLElement | null {
	const root = view.shadowRoot;
	if (!root) return null;
	const candidates = queryDeepAll<HTMLElement>(
		root,
		"button, wa-button",
		"planu-event-groups",
	);
	for (const el of candidates) {
		// Skip internal shadow buttons of wa-button hosts we already inspect.
		const host =
			(el.getRootNode() as ShadowRoot | Document) instanceof ShadowRoot
				? (el.getRootNode() as ShadowRoot).host
				: null;
		if (host?.localName === "wa-button") continue;
		if (
			readExpanded(el) !== null &&
			accessibleLabel(el).includes(expectedMonth)
		) {
			return el;
		}
	}
	return null;
}

function findVisibleGrid(view: ViewProbe): HTMLElement | null {
	const root = view.shadowRoot;
	if (!root) return null;
	const grids = queryDeepAll<HTMLElement>(
		root,
		'[role="grid"]',
		"planu-event-groups",
	);
	return grids.find((grid) => grid.checkVisibility()) ?? null;
}

function findCalendarNavButton(
	view: ViewProbe,
	direction: "previous" | "next",
): HTMLElement | null {
	const root = view.shadowRoot;
	if (!root) return null;
	const pattern =
		direction === "previous"
			? /mes anterior|anterior|previous/i
			: /mes siguiente|siguiente|next/i;
	const candidates = queryDeepAll<HTMLElement>(
		root,
		"button, wa-button",
		"planu-event-groups",
	);
	for (const el of candidates) {
		const host =
			(el.getRootNode() as ShadowRoot | Document) instanceof ShadowRoot
				? (el.getRootNode() as ShadowRoot).host
				: null;
		if (host?.localName === "wa-button") continue;
		if (!el.checkVisibility()) continue;
		if (pattern.test(accessibleLabel(el))) return el;
	}
	return null;
}

function findDayCell(grid: HTMLElement, date: Date): HTMLElement | null {
	const key = String(dayKey(date));
	const iso = isoDate(date);
	const byAttr = grid.querySelector<HTMLElement>(
		`[role="gridcell"][data-key="${key}"], [role="gridcell"][data-date="${iso}"], [data-key="${key}"], [data-date="${iso}"]`,
	);
	if (byAttr) return byAttr;

	const dayNum = String(date.getDate());
	const month = monthNameEs(date);
	const cells = [
		...grid.querySelectorAll<HTMLElement>('[role="gridcell"]'),
	].filter(
		(cell) =>
			!cell.classList.contains("outside") && !cell.hasAttribute("data-outside"),
	);
	for (const cell of cells) {
		const label = accessibleLabel(cell);
		if (label.includes(month) && new RegExp(`\\b${dayNum}\\b`).test(label)) {
			return cell;
		}
		const dayEl = cell.querySelector(".day");
		if (dayEl && normalizedText(dayEl) === dayNum) return cell;
		if (normalizedText(cell) === dayNum) return cell;
	}
	return null;
}

function hasPlanMarker(cell: HTMLElement, emptyBaseline: HTMLElement): boolean {
	for (const attr of [
		"data-has-plans",
		"data-has-events",
		"data-plans",
		"data-events",
		"data-count",
	]) {
		const value = cell.getAttribute(attr);
		if (value !== null && value !== "0" && value !== "false") return true;
	}
	for (const cls of ["has-plans", "has-events", "has-plan", "marked", "busy"]) {
		if (
			cell.classList.contains(cls) &&
			!emptyBaseline.classList.contains(cls)
		) {
			return true;
		}
	}
	if (
		cell.querySelectorAll("*").length >
		emptyBaseline.querySelectorAll("*").length
	) {
		return true;
	}
	const afterContent = getComputedStyle(cell, "::after").content;
	const baselineAfter = getComputedStyle(emptyBaseline, "::after").content;
	if (afterContent !== "none" && baselineAfter === "none") return true;

	const beforeContent = getComputedStyle(cell, "::before").content;
	const baselineBefore = getComputedStyle(emptyBaseline, "::before").content;
	if (beforeContent !== "none" && baselineBefore === "none") return true;

	return false;
}

function clickDayCell(cell: HTMLElement): void {
	const target = cell.querySelector<HTMLElement>("button, wa-button") ?? cell;
	target.click();
}

function findDayPlanLinks(view: ViewProbe): HTMLAnchorElement[] {
	const root = view.shadowRoot;
	if (!root) return [];
	return queryDeepAll<HTMLAnchorElement>(
		root,
		'a[href*="/app/events/"]',
		"planu-event-groups",
	).filter((link) => link.checkVisibility());
}

function findCreateForDayButton(
	view: ViewProbe,
	dayNumber: number,
): HTMLElement | null {
	const root = view.shadowRoot;
	if (!root) return null;
	const expected = `Plan el día ${dayNumber}`;
	const candidates = queryDeepAll<HTMLElement>(
		root,
		"button, wa-button, a",
		"planu-event-groups",
	);
	for (const el of candidates) {
		const host =
			(el.getRootNode() as ShadowRoot | Document) instanceof ShadowRoot
				? (el.getRootNode() as ShadowRoot).host
				: null;
		if (host?.localName === "wa-button") continue;
		if (!el.checkVisibility()) continue;
		if (normalizedText(el) === expected) return el;
	}
	return null;
}

async function mountView(
	events: StoredEvent[],
	ownerId = uniqueOwnerId(),
	storedView: string | null = null,
): Promise<ViewProbe> {
	if (storedView === null) localStorage.removeItem(VIEW_KEY);
	else localStorage.setItem(VIEW_KEY, storedView);

	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.user = { uid: ownerId };
	view.eventsSnapshot = { status: "ready", events };
	document.body.append(view);
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);
	return view;
}

function recordNavigations(view: ViewProbe): NavigateRequest[] {
	const seen: NavigateRequest[] = [];
	view.addEventListener("planu-navigate", (domEvent) => {
		seen.push((domEvent as CustomEvent<NavigateRequest>).detail);
	});
	return seen;
}

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");
});

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem(VIEW_KEY);
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("the month button opens the calendar grid over the list and marks days with plans", async () => {
	await setViewport(390, 844);
	const today = new Date();
	const { busyDate, emptyDate1, emptyDate2 } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[makeEvent("busy-1", ownerId, busyDate, "MARKER_BUSY_DAY_HU1176")],
		ownerId,
	);

	const currentMonth = monthNameEs(today);
	const toggle = findMonthToggle(view, currentMonth);
	const list =
		view.shadowRoot?.querySelector<HTMLElement>("planu-event-groups");

	expect(toggle).not.toBeNull();
	expect(toggle?.checkVisibility()).toBe(true);
	expect(toggle ? readExpanded(toggle) : null).toBe("false");
	expect(findVisibleGrid(view)).toBeNull();
	expect(list?.checkVisibility()).toBe(true);

	const listTopBefore = list?.getBoundingClientRect().top;

	toggle?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const grid = findVisibleGrid(view);
	expect(toggle ? readExpanded(toggle) : null).toBe("true");
	expect(grid).not.toBeNull();
	expect(list?.isConnected).toBe(true);

	const panelId = toggle?.getAttribute("aria-controls");
	const panel =
		panelId && toggle?.getRootNode() instanceof ShadowRoot
			? (toggle.getRootNode() as ShadowRoot).getElementById(panelId)
			: null;
	const panelRect = panel?.getBoundingClientRect();
	const toggleRect = toggle?.getBoundingClientRect();
	const gridRect = grid?.getBoundingClientRect();
	const listRect = list?.getBoundingClientRect();
	expect(
		listRect && listTopBefore !== undefined
			? Math.abs(listRect.top - listTopBefore) <= 4
			: false,
	).toBe(true);
	expect(
		panelRect && listRect ? panelRect.top <= listRect.top + 4 : false,
	).toBe(true);
	expect(
		gridRect && panelRect && toggleRect
			? gridRect.top >= toggleRect.bottom - 1 &&
					gridRect.bottom <= panelRect.bottom + 1
			: false,
	).toBe(true);

	const busyCell = grid ? findDayCell(grid, busyDate) : null;
	const emptyCell1 = grid ? findDayCell(grid, emptyDate1) : null;
	const emptyCell2 = grid ? findDayCell(grid, emptyDate2) : null;
	expect(busyCell).not.toBeNull();
	expect(emptyCell1).not.toBeNull();
	expect(emptyCell2).not.toBeNull();
	expect(
		busyCell && emptyCell1 ? hasPlanMarker(busyCell, emptyCell1) : false,
	).toBe(true);
	expect(
		emptyCell2 && emptyCell1 ? hasPlanMarker(emptyCell2, emptyCell1) : true,
	).toBe(false);

	toggle?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);
	expect(toggle ? readExpanded(toggle) : null).toBe("false");
	expect(findVisibleGrid(view)).toBeNull();
});

test("previous and next month buttons update the visible month and toggle label", async () => {
	await setViewport(390, 844);
	const today = new Date();
	const { nextMonthDate } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[
			makeEvent(
				"next-month-1",
				ownerId,
				nextMonthDate,
				"MARKER_NEXT_MONTH_HU1176",
			),
		],
		ownerId,
	);

	const currentMonth = monthNameEs(today);
	const nextMonth = monthNameEs(nextMonthDate);
	const toggle = findMonthToggle(view, currentMonth);
	expect(toggle).not.toBeNull();

	toggle?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const nextBtn = findCalendarNavButton(view, "next");
	const prevBtn = findCalendarNavButton(view, "previous");
	expect(nextBtn).not.toBeNull();
	expect(prevBtn).not.toBeNull();

	nextBtn?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	expect(findMonthToggle(view, nextMonth)).not.toBeNull();
	const grid = findVisibleGrid(view);
	const nextCell = grid ? findDayCell(grid, nextMonthDate) : null;
	const otherNextDay = localNoon(
		nextMonthDate.getFullYear(),
		nextMonthDate.getMonth(),
		15,
	);
	const emptyNextCell = grid ? findDayCell(grid, otherNextDay) : null;
	expect(nextCell).not.toBeNull();
	expect(
		nextCell && emptyNextCell ? hasPlanMarker(nextCell, emptyNextCell) : false,
	).toBe(true);

	findCalendarNavButton(view, "previous")?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);
	expect(findMonthToggle(view, currentMonth)).not.toBeNull();
});

test("choosing a day shows its plans as links to the event page and offers creating one that day", async () => {
	await setViewport(390, 844);
	const today = new Date();
	const { busyDate, emptyDate1 } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[makeEvent("plan-day-1", ownerId, busyDate, "MARKER_DAY_PLAN_HU1176")],
		ownerId,
	);
	const seen = recordNavigations(view);

	const toggle = findMonthToggle(view, monthNameEs(today));
	expect(toggle).not.toBeNull();
	toggle?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const grid = findVisibleGrid(view);
	const busyCell = grid ? findDayCell(grid, busyDate) : null;
	expect(busyCell).not.toBeNull();
	if (busyCell) clickDayCell(busyCell);
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const links = findDayPlanLinks(view);
	const planLink = links.find((link) =>
		normalizedText(link).includes("MARKER_DAY_PLAN_HU1176"),
	);
	expect(planLink).not.toBeUndefined();
	expect(planLink?.getAttribute("href")).toBe("/app/events/plan-day-1");

	planLink?.click();
	await view.updateComplete;
	expect(seen.at(-1)?.path).toBe("/app/events/plan-day-1");

	const createBusy = findCreateForDayButton(view, busyDate.getDate());
	expect(createBusy).not.toBeNull();
	createBusy?.click();
	await view.updateComplete;
	const busyCreatePath = seen.at(-1)?.path ?? "";
	expect(busyCreatePath.startsWith("/app/events/new")).toBe(true);
	expect(busyCreatePath).toContain(isoDate(busyDate));

	const emptyCell = grid ? findDayCell(grid, emptyDate1) : null;
	expect(emptyCell).not.toBeNull();
	if (emptyCell) clickDayCell(emptyCell);
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	expect(
		findDayPlanLinks(view).some((link) =>
			normalizedText(link).includes("MARKER_DAY_PLAN_HU1176"),
		),
	).toBe(false);

	const createEmpty = findCreateForDayButton(view, emptyDate1.getDate());
	expect(createEmpty).not.toBeNull();
	createEmpty?.click();
	await view.updateComplete;
	const emptyCreatePath = seen.at(-1)?.path ?? "";
	expect(emptyCreatePath.startsWith("/app/events/new")).toBe(true);
	expect(emptyCreatePath).toContain(isoDate(emptyDate1));
});

test("keyboard navigation selects a day, shows its plan links and offers creating a plan that day", async () => {
	await setViewport(390, 844);
	const today = new Date();
	const { adjacentDate, adjacentKey } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[makeEvent("plan-kb-1", ownerId, adjacentDate, "MARKER_KB_PLAN_HU1176")],
		ownerId,
	);

	const toggle = findMonthToggle(view, monthNameEs(today));
	expect(toggle).not.toBeNull();
	toggle?.click();
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const grid = findVisibleGrid(view);
	expect(grid).not.toBeNull();
	const tabbable = grid?.querySelector<HTMLElement>(
		'[role="gridcell"][tabindex="0"], [role="gridcell"] button[tabindex="0"]',
	);
	expect(tabbable).not.toBeNull();

	tabbable?.focus();
	tabbable?.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: adjacentKey,
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const nextTabbable = grid?.querySelector<HTMLElement>(
		'[role="gridcell"][tabindex="0"], [role="gridcell"] button[tabindex="0"]',
	);
	expect(nextTabbable).not.toBeNull();
	nextTabbable?.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "Enter",
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await view.updateComplete;
	await flushTree(view.shadowRoot ?? view);

	const links = findDayPlanLinks(view);
	const planLink = links.find((link) =>
		normalizedText(link).includes("MARKER_KB_PLAN_HU1176"),
	);
	expect(planLink).not.toBeUndefined();
	expect(planLink?.getAttribute("href")).toBe("/app/events/plan-kb-1");
	expect(findCreateForDayButton(view, adjacentDate.getDate())).not.toBeNull();
});

test("on desktop the month calendar stays fixed beside the list without overflow", async () => {
	await setViewport(1280, 800);
	const today = new Date();
	const { busyDate } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[makeEvent("desk-1", ownerId, busyDate, "MARKER_DESKTOP_HU1176")],
		ownerId,
	);

	const grid = findVisibleGrid(view);
	const list =
		view.shadowRoot?.querySelector<HTMLElement>("planu-event-groups");
	expect(grid).not.toBeNull();
	expect(list).not.toBeNull();
	expect(grid?.checkVisibility()).toBe(true);
	expect(list?.checkVisibility()).toBe(true);

	const gridRect = grid?.getBoundingClientRect();
	const listRect = list?.getBoundingClientRect();
	const sideBySide =
		gridRect && listRect
			? gridRect.right <= listRect.left + 4 ||
				listRect.right <= gridRect.left + 4
			: false;
	expect(sideBySide).toBe(true);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});

test("calendar view is removed and a saved calendar view preference does not break the list", async () => {
	await setViewport(390, 844);
	const today = new Date();
	const { busyDate } = pickDistinctDays(today);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		[makeEvent("stored-cal-1", ownerId, busyDate, "MARKER_STORED_CAL_HU1176")],
		ownerId,
		"calendar",
	);

	expect(
		queryDeepAll(view.shadowRoot ?? view, "planu-calendar-view"),
	).toHaveLength(0);
	expect(
		queryDeepAll(view.shadowRoot ?? view, "wa-radio-group.views"),
	).toHaveLength(0);
	const list =
		view.shadowRoot?.querySelector<HTMLElement>("planu-event-groups");
	expect(list).not.toBeNull();
	expect(list?.checkVisibility()).toBe(true);
	const cards = queryDeepAll<HTMLElement & { event?: StoredEvent }>(
		list?.shadowRoot ?? view,
		"planu-event-card",
	);
	expect(cards.map((card) => card.event?.id)).toContain("stored-cal-1");
});
