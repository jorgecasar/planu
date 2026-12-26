import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import type { ViewMode } from "../../domain/view-mode.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;
const VIEW_KEY = "planu.events.view";

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%232b1f3a'/%3E%3C/svg%3E";

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type AgendaProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
};

type CalendarProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
};

type CardProbe = HTMLElement & {
	event: StoredEvent;
	updateComplete: Promise<unknown>;
};

type DetailsProbe = HTMLElement & {
	open: boolean;
	updateComplete?: Promise<unknown>;
};

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-views-rail-${nextOwnerSeq}`;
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

function agendaSampleEvents(ownerId: string): StoredEvent[] {
	return [
		// Three events on the same upcoming day to distinguish 1, 2 and 3 columns.
		makeEvent("day-1", ownerId, {
			title: "MARKER_DAY_1_HU980 Morning coffee walk",
			location: "Alameda Park",
			imageUrl: COVER_SVG,
			tags: ["outdoor"],
			startDate: relativeDay(5, 9),
			endDate: relativeDay(5, 11),
		}),
		makeEvent("day-2", ownerId, {
			title: "MARKER_DAY_2_HU980 Ceramics studio open house",
			location: "Old Quarter",
			tags: ["art"],
			startDate: relativeDay(5, 13),
			endDate: relativeDay(5, 15),
		}),
		makeEvent("day-3", ownerId, {
			title: "MARKER_DAY_3_HU980 Rooftop acoustic concert and tapas",
			location: "House of Flowers Courtyard, Triana 14",
			imageUrl: COVER_SVG,
			tags: ["music", "food"],
			startDate: relativeDay(5, 20),
			endDate: relativeDay(5, 22),
		}),
		// Two undated events to verify the "Without a date" section matches the grid.
		makeEvent("undated-1", ownerId, {
			title: "MARKER_UNDATED_1_HU980 Weekend ramen crawl",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		makeEvent("undated-2", ownerId, {
			title: "MARKER_UNDATED_2_HU980 Botanical garden picnic",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		// Two past events on the same ended day.
		makeEvent("past-1", ownerId, {
			title: "MARKER_PAST_1_HU980 Winter cinema night",
			startDate: relativeDay(-10, 17),
			endDate: relativeDay(-10, 19),
		}),
		makeEvent("past-2", ownerId, {
			title: "MARKER_PAST_2_HU980 Board game marathon",
			startDate: relativeDay(-10, 20),
			endDate: relativeDay(-10, 22),
		}),
	];
}

function calendarSampleEvents(ownerId: string): StoredEvent[] {
	return [
		makeEvent("cal-long", ownerId, {
			title:
				"MARKER_CAL_LONG_HU980 Annual neighborhood music, food and outdoor cinema festival",
			startDate: relativeDay(2, 10),
			endDate: relativeDay(2, 13),
		}),
		makeEvent("cal-multi", ownerId, {
			title: "MARKER_CAL_MULTI_HU980 Three-day design conference",
			startDate: relativeDay(4, 9),
			endDate: relativeDay(6, 18),
		}),
		makeEvent("cal-undated", ownerId, {
			title: "MARKER_CAL_UNDATED_HU980 Unscheduled meetup",
			startDate: null,
			endDate: null,
			allDay: true,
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

async function waitForImages(root: ParentNode | null): Promise<void> {
	const images = [...(root?.querySelectorAll("img") ?? [])];
	await Promise.all(
		images.map((img) => {
			if (img.complete) return Promise.resolve();
			return new Promise<void>((resolve) => {
				img.addEventListener("load", () => resolve(), { once: true });
				img.addEventListener("error", () => resolve(), { once: true });
			});
		}),
	);
}

async function settleAgendaCards(agenda: AgendaProbe | null): Promise<void> {
	if (!agenda) return;
	await agenda.updateComplete;
	const cards = [
		...(agenda.shadowRoot?.querySelectorAll<CardProbe>("planu-event-card") ??
			[]),
	];
	await Promise.all(
		cards.map(async (card) => {
			await card.updateComplete;
			const waCard = card.shadowRoot?.querySelector<
				HTMLElement & { updateComplete?: Promise<unknown> }
			>("wa-card");
			if (waCard?.updateComplete) await waCard.updateComplete;
			await waitForImages(card.shadowRoot);
		}),
	);
	await nextFrames();
}

async function setViewport(width: number, height: number): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
	await settle();
	await nextFrames();
}

async function mountView(
	mode: ViewMode,
	events: StoredEvent[],
	ownerId = uniqueOwnerId(),
	openPast = true,
): Promise<ViewProbe> {
	localStorage.setItem(VIEW_KEY, mode);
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

	if (mode === "agenda") {
		const agenda =
			view.shadowRoot?.querySelector<AgendaProbe>("planu-agenda-view") ?? null;
		await agenda?.updateComplete;
		if (openPast && agenda) {
			const details =
				agenda.shadowRoot?.querySelector<DetailsProbe>("wa-details");
			if (details) {
				details.open = true;
				if (details.updateComplete) await details.updateComplete;
			}
		}
		await settleAgendaCards(agenda);
	} else if (mode === "calendar") {
		const calendar =
			view.shadowRoot?.querySelector<CalendarProbe>("planu-calendar-view") ??
			null;
		await calendar?.updateComplete;
		await nextFrames();
	}

	return view;
}

function getAgenda(view: ViewProbe): AgendaProbe | null {
	return (
		view.shadowRoot?.querySelector<AgendaProbe>("planu-agenda-view") ?? null
	);
}

function getCalendar(view: ViewProbe): CalendarProbe | null {
	return (
		view.shadowRoot?.querySelector<CalendarProbe>("planu-calendar-view") ?? null
	);
}

function getMainSlot(view: ViewProbe): HTMLElement | null {
	return (
		view.shadowRoot?.querySelector<HTMLElement>(
			"planu-agenda-view, planu-calendar-view",
		)?.parentElement ?? null
	);
}

function getAgendaCards(agenda: AgendaProbe | null): CardProbe[] {
	return [
		...(agenda?.shadowRoot?.querySelectorAll<CardProbe>("planu-event-card") ??
			[]),
	];
}

function getCardById(agenda: AgendaProbe | null, id: string): CardProbe | null {
	return getAgendaCards(agenda).find((card) => card.event.id === id) ?? null;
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
	const filters = view.shadowRoot?.querySelector("planu-event-filters");
	const search = filters?.shadowRoot?.querySelector('wa-input[type="search"]');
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
			if (
				(search && composedContains(region, search)) ||
				(ownership && composedContains(region, ownership))
			) {
				return region;
			}
		}
	}
	return null;
}

function hasNonZeroOrder(node: Element, boundary: ShadowRoot): boolean {
	let current: Node | null = node;
	while (current && current !== boundary) {
		if (current instanceof HTMLElement) {
			const order = getComputedStyle(current).order;
			if (order !== "0" && order !== "") return true;
		}
		current = current.parentNode;
	}
	return false;
}

function followsInDom(a: Element, b: Element): boolean {
	return (
		(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
	);
}

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem(VIEW_KEY);
	localStorage.removeItem("planu.events.sort");
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("below 1280px calendar and agenda fit beside the rail without overflow, and agenda uses one column", async () => {
	for (const [width, height] of [
		[768, 900],
		[1024, 768],
		[1279, 800],
	] as const) {
		// Agenda view
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const agendaView = await mountView(
			"agenda",
			agendaSampleEvents(ownerId),
			ownerId,
			true,
		);
		const agenda = getAgenda(agendaView);
		const agendaCards = getAgendaCards(agenda);
		expect(agenda, `${width}px agenda mounted`).not.toBeNull();
		expect(agendaCards, `${width}px agenda cards`).toHaveLength(7);

		const day1 = getCardById(
			agenda,
			"day-1",
		)?.getBoundingClientRect() as DOMRect;
		const day2 = getCardById(
			agenda,
			"day-2",
		)?.getBoundingClientRect() as DOMRect;
		const day3 = getCardById(
			agenda,
			"day-3",
		)?.getBoundingClientRect() as DOMRect;
		const und1 = getCardById(
			agenda,
			"undated-1",
		)?.getBoundingClientRect() as DOMRect;
		const und2 = getCardById(
			agenda,
			"undated-2",
		)?.getBoundingClientRect() as DOMRect;
		const past1 = getCardById(
			agenda,
			"past-1",
		)?.getBoundingClientRect() as DOMRect;
		const past2 = getCardById(
			agenda,
			"past-2",
		)?.getBoundingClientRect() as DOMRect;

		// Single column: each subsequent card stacks below the previous one.
		expect(day2.top, `${width}px day-2 below day-1`).toBeGreaterThanOrEqual(
			day1.bottom - 1,
		);
		expect(
			Math.abs(day2.left - day1.left),
			`${width}px day-2 aligned with day-1`,
		).toBeLessThanOrEqual(4);
		expect(day3.top, `${width}px day-3 below day-2`).toBeGreaterThanOrEqual(
			day2.bottom - 1,
		);
		expect(
			Math.abs(day3.left - day1.left),
			`${width}px day-3 aligned with day-1`,
		).toBeLessThanOrEqual(4);
		expect(
			und2.top,
			`${width}px undated-2 below undated-1`,
		).toBeGreaterThanOrEqual(und1.bottom - 1);
		expect(
			Math.abs(und2.left - und1.left),
			`${width}px undated-2 aligned with undated-1`,
		).toBeLessThanOrEqual(4);
		expect(past2.top, `${width}px past-2 below past-1`).toBeGreaterThanOrEqual(
			past1.bottom - 1,
		);
		expect(
			Math.abs(past2.left - past1.left),
			`${width}px past-2 aligned with past-1`,
		).toBeLessThanOrEqual(4);

		if (width >= 1024) {
			const rail = findFilterRail(agendaView);
			const agendaMain = getMainSlot(agendaView);
			expect(rail, `${width}px agenda rail`).not.toBeNull();
			expect(agendaMain, `${width}px agenda column`).not.toBeNull();
			const railRect = rail?.getBoundingClientRect() as DOMRect;
			const agendaRect = agenda?.getBoundingClientRect() as DOMRect;
			const mainRect = agendaMain?.getBoundingClientRect() as DOMRect;
			expect(
				agendaRect.left,
				`${width}px agenda beside rail`,
			).toBeGreaterThanOrEqual(railRect.right - 2);
			expect(
				day1.right,
				`${width}px agenda card inside column`,
			).toBeLessThanOrEqual(mainRect.right + 2);
			expect(
				day1.width,
				`${width}px agenda card uses column width`,
			).toBeGreaterThanOrEqual(460);
		}

		expect(
			document.documentElement.scrollWidth,
			`${width}px agenda no document overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(
			agendaView.scrollWidth,
			`${width}px agenda no host overflow`,
		).toBeLessThanOrEqual(agendaView.clientWidth + 1);

		// Calendar view (beside rail from 1024px, using available width without overflow)
		if (width >= 1024) {
			document.body.replaceChildren();
			await setViewport(width, height);
			const calOwner = uniqueOwnerId();
			const calView = await mountView(
				"calendar",
				calendarSampleEvents(calOwner),
				calOwner,
			);
			const rail = findFilterRail(calView);
			const calendar = getCalendar(calView);
			const calMain = getMainSlot(calView);
			expect(rail, `${width}px calendar rail`).not.toBeNull();
			expect(calendar, `${width}px calendar mounted`).not.toBeNull();
			expect(calMain, `${width}px calendar column`).not.toBeNull();

			const railRect = rail?.getBoundingClientRect() as DOMRect;
			const calRect = calendar?.getBoundingClientRect() as DOMRect;
			const calMainRect = calMain?.getBoundingClientRect() as DOMRect;
			const grid = calendar?.shadowRoot?.querySelector(
				'[role="grid"]',
			) as HTMLElement | null;
			expect(grid, `${width}px calendar grid`).not.toBeNull();
			const gridRect = grid?.getBoundingClientRect() as DOMRect;

			expect(
				calRect.left,
				`${width}px calendar beside rail`,
			).toBeGreaterThanOrEqual(railRect.right - 2);
			expect(
				calRect.width,
				`${width}px calendar fills space left by rail`,
			).toBeGreaterThanOrEqual(calMainRect.width - 4);
			expect(
				gridRect.right,
				`${width}px calendar grid fits inside column`,
			).toBeLessThanOrEqual(calMainRect.right + 2);
			expect(
				document.documentElement.scrollWidth,
				`${width}px calendar no document overflow`,
			).toBeLessThanOrEqual(document.documentElement.clientWidth);
			expect(
				calView.scrollWidth,
				`${width}px calendar no host overflow`,
			).toBeLessThanOrEqual(calView.clientWidth + 1);
		}
	}
});

test("from 1280px calendar uses the rail remainder and agenda uses two columns with unchanged DOM and keyboard order", async () => {
	for (const [width, height] of [
		[1280, 800],
		[1440, 900],
	] as const) {
		// Agenda view
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(
			"agenda",
			agendaSampleEvents(ownerId),
			ownerId,
			true,
		);
		const rail = findFilterRail(view);
		const agenda = getAgenda(view);
		const root = agenda?.shadowRoot as ShadowRoot;
		const mainSlot = getMainSlot(view);

		expect(rail, `${width}px agenda rail`).not.toBeNull();
		expect(agenda, `${width}px agenda mounted`).not.toBeNull();
		expect(mainSlot, `${width}px agenda column`).not.toBeNull();

		const railRect = rail?.getBoundingClientRect() as DOMRect;
		const agendaRect = agenda?.getBoundingClientRect() as DOMRect;
		expect(
			agendaRect.left,
			`${width}px agenda beside rail`,
		).toBeGreaterThanOrEqual(railRect.right - 2);

		const day1 = getCardById(
			agenda,
			"day-1",
		)?.getBoundingClientRect() as DOMRect;
		const day2 = getCardById(
			agenda,
			"day-2",
		)?.getBoundingClientRect() as DOMRect;
		const day3 = getCardById(
			agenda,
			"day-3",
		)?.getBoundingClientRect() as DOMRect;
		const und1 = getCardById(
			agenda,
			"undated-1",
		)?.getBoundingClientRect() as DOMRect;
		const und2 = getCardById(
			agenda,
			"undated-2",
		)?.getBoundingClientRect() as DOMRect;
		const past1 = getCardById(
			agenda,
			"past-1",
		)?.getBoundingClientRect() as DOMRect;
		const past2 = getCardById(
			agenda,
			"past-2",
		)?.getBoundingClientRect() as DOMRect;

		// Upcoming day: two columns, card 3 wraps to row 2 under card 1.
		expect(
			Math.abs(day1.top - day2.top),
			`${width}px day row 1`,
		).toBeLessThanOrEqual(4);
		expect(day2.left, `${width}px day-2 right of day-1`).toBeGreaterThanOrEqual(
			day1.right - 2,
		);
		expect(
			Math.abs(day1.width - day2.width),
			`${width}px day column widths`,
		).toBeLessThanOrEqual(4);
		expect(day3.top, `${width}px day-3 row 2`).toBeGreaterThanOrEqual(
			day1.bottom - 1,
		);
		expect(
			Math.abs(day3.left - day1.left),
			`${width}px day-3 col 1`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(day3.width - day1.width),
			`${width}px day-3 width`,
		).toBeLessThanOrEqual(4);
		expect(day1.width, `${width}px day-1 <= 600`).toBeLessThanOrEqual(602);
		expect(day2.width, `${width}px day-2 <= 600`).toBeLessThanOrEqual(602);

		// Undated section shares the same two columns.
		expect(
			Math.abs(und1.top - und2.top),
			`${width}px undated row 1`,
		).toBeLessThanOrEqual(4);
		expect(
			und2.left,
			`${width}px undated-2 right of undated-1`,
		).toBeGreaterThanOrEqual(und1.right - 2);
		expect(
			Math.abs(und1.left - day1.left),
			`${width}px undated-1 col 1`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(und2.left - day2.left),
			`${width}px undated-2 col 2`,
		).toBeLessThanOrEqual(4);

		// Past day (when open) uses the same two columns.
		expect(
			Math.abs(past1.top - past2.top),
			`${width}px past row 1`,
		).toBeLessThanOrEqual(4);
		expect(
			past2.left,
			`${width}px past-2 right of past-1`,
		).toBeGreaterThanOrEqual(past1.right - 2);
		expect(
			Math.abs(past1.width - past2.width),
			`${width}px past widths`,
		).toBeLessThanOrEqual(4);

		// DOM and keyboard order remain chronological and unaltered.
		const cards = getAgendaCards(agenda);
		expect(cards.map((card) => card.event.id)).toEqual([
			"day-1",
			"day-2",
			"day-3",
			"undated-1",
			"undated-2",
			"past-1",
			"past-2",
		]);
		const headings = [
			...root.querySelectorAll<HTMLElement>('h2:not([aria-hidden="true"])'),
		];
		expect(headings.length, `${width}px agenda day headings`).toBe(3);
		expect(
			followsInDom(
				headings[0] as HTMLElement,
				getCardById(agenda, "day-1") as CardProbe,
			),
		).toBe(true);
		expect(
			followsInDom(
				getCardById(agenda, "day-3") as CardProbe,
				headings[1] as HTMLElement,
			),
		).toBe(true);
		expect(
			followsInDom(
				getCardById(agenda, "undated-2") as CardProbe,
				headings[2] as HTMLElement,
			),
		).toBe(true);

		for (const card of cards) {
			expect(hasNonZeroOrder(card, root), card.event.id).toBe(false);
			const openLink =
				card.shadowRoot?.querySelector<HTMLAnchorElement>("a.open");
			expect(openLink, card.event.id).not.toBeNull();
			expect(openLink?.tabIndex ?? 0, card.event.id).toBeLessThanOrEqual(0);
		}
		expect(
			cards.map((card) =>
				card.shadowRoot?.querySelector("a.open")?.textContent?.trim(),
			),
		).toEqual([
			"MARKER_DAY_1_HU980 Morning coffee walk",
			"MARKER_DAY_2_HU980 Ceramics studio open house",
			"MARKER_DAY_3_HU980 Rooftop acoustic concert and tapas",
			"MARKER_UNDATED_1_HU980 Weekend ramen crawl",
			"MARKER_UNDATED_2_HU980 Botanical garden picnic",
			"MARKER_PAST_1_HU980 Winter cinema night",
			"MARKER_PAST_2_HU980 Board game marathon",
		]);

		expect(
			document.documentElement.scrollWidth,
			`${width}px agenda no document overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(
			view.scrollWidth,
			`${width}px agenda no host overflow`,
		).toBeLessThanOrEqual(view.clientWidth + 1);

		// Calendar view
		document.body.replaceChildren();
		await setViewport(width, height);
		const calOwner = uniqueOwnerId();
		const calView = await mountView(
			"calendar",
			calendarSampleEvents(calOwner),
			calOwner,
		);
		const calRail = findFilterRail(calView);
		const calendar = getCalendar(calView);
		const calMain = getMainSlot(calView);
		expect(calRail, `${width}px calendar rail`).not.toBeNull();
		expect(calendar, `${width}px calendar mounted`).not.toBeNull();
		expect(calMain, `${width}px calendar column`).not.toBeNull();
		const calRailRect = calRail?.getBoundingClientRect() as DOMRect;
		const calRect = calendar?.getBoundingClientRect() as DOMRect;
		const calMainRect = calMain?.getBoundingClientRect() as DOMRect;
		expect(
			calRect.left,
			`${width}px calendar beside rail`,
		).toBeGreaterThanOrEqual(calRailRect.right - 2);
		expect(
			calRect.width,
			`${width}px calendar fills space left by rail`,
		).toBeGreaterThanOrEqual(calMainRect.width - 4);
		expect(
			document.documentElement.scrollWidth,
			`${width}px calendar no document overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
});

test("resizing between 1279px and 1280px switches the agenda cleanly between one and two columns", async () => {
	await setViewport(1279, 800);
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		"agenda",
		agendaSampleEvents(ownerId),
		ownerId,
		true,
	);
	const agenda = getAgenda(view);

	const day1At1279 = getCardById(
		agenda,
		"day-1",
	)?.getBoundingClientRect() as DOMRect;
	const day2At1279 = getCardById(
		agenda,
		"day-2",
	)?.getBoundingClientRect() as DOMRect;
	expect(day2At1279.top).toBeGreaterThanOrEqual(day1At1279.bottom - 1);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);

	await setViewport(1280, 800);
	await settleAgendaCards(agenda);
	const day1At1280 = getCardById(
		agenda,
		"day-1",
	)?.getBoundingClientRect() as DOMRect;
	const day2At1280 = getCardById(
		agenda,
		"day-2",
	)?.getBoundingClientRect() as DOMRect;
	const day3At1280 = getCardById(
		agenda,
		"day-3",
	)?.getBoundingClientRect() as DOMRect;
	expect(Math.abs(day1At1280.top - day2At1280.top)).toBeLessThanOrEqual(4);
	expect(day2At1280.left).toBeGreaterThanOrEqual(day1At1280.right - 2);
	expect(day3At1280.top).toBeGreaterThanOrEqual(day1At1280.bottom - 1);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);

	await setViewport(1279, 800);
	await settleAgendaCards(agenda);
	const day1Back = getCardById(
		agenda,
		"day-1",
	)?.getBoundingClientRect() as DOMRect;
	const day2Back = getCardById(
		agenda,
		"day-2",
	)?.getBoundingClientRect() as DOMRect;
	expect(day2Back.top).toBeGreaterThanOrEqual(day1Back.bottom - 1);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
});
