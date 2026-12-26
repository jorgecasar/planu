import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%232b1f3a'/%3E%3C/svg%3E";

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type GroupsProbe = HTMLElement & {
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
	return `u-twocol-${nextOwnerSeq}`;
}

function relativeDay(dayOffset: number, hour: number): Date {
	const date = new Date();
	date.setDate(date.getDate() + dayOffset);
	date.setHours(hour, 0, 0, 0);
	return date;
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
		startDate: relativeDay(20, 18),
		endDate: relativeDay(20, 20),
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

function fullSectionsEvents(ownerId: string): StoredEvent[] {
	return [
		// Next up (single-day, soonest from today)
		makeEvent("next-1", ownerId, {
			title: "MARKER_NEXT_HU979 Jazz and tapas night",
			description:
				"Quartet concert under the orange trees with doors opening early and shared plates.",
			location: "House of Flowers Courtyard, Triana 14",
			imageUrl: COVER_SVG,
			tags: ["music", "outdoor"],
			startDate: relativeDay(2, 20),
			endDate: relativeDay(2, 22),
		}),
		// Ending soon (multi-day periods ending within 10 days)
		makeEvent("ending-1", ownerId, {
			title: "MARKER_ENDING_1_HU979 Analog photo retrospective",
			location: "Contemporary Art Center, Room 2",
			imageUrl: COVER_SVG,
			tags: ["culture"],
			startDate: relativeDay(-2, 10),
			endDate: relativeDay(3, 20),
		}),
		makeEvent("ending-2", ownerId, {
			title: "MARKER_ENDING_2_HU979 Ceramic street fair",
			location: "Main Plaza",
			tags: ["market"],
			startDate: relativeDay(-1, 10),
			endDate: relativeDay(6, 20),
		}),
		// Upcoming
		makeEvent("upcoming-1", ownerId, {
			title: "MARKER_UPCOMING_1_HU979 Sourdough bread workshop",
			location: "Sun Bakery 14",
			imageUrl: COVER_SVG,
			tags: ["workshop"],
			startDate: relativeDay(15, 10),
			endDate: relativeDay(15, 13),
		}),
		makeEvent("upcoming-2", ownerId, {
			title: "MARKER_UPCOMING_2_HU979 Sunday vinyl market",
			location: "Alameda",
			tags: ["outdoor"],
			startDate: relativeDay(18, 11),
			endDate: relativeDay(18, 15),
			allDay: true,
		}),
		makeEvent("upcoming-3", ownerId, {
			title: "MARKER_UPCOMING_3_HU979 Graphic design meetup",
			location: "Artillery Factory, Central Hall",
			imageUrl: COVER_SVG,
			tags: ["design", "culture"],
			startDate: relativeDay(22, 18),
			endDate: relativeDay(22, 21),
		}),
		// Not planned yet (no dates)
		makeEvent("undated-1", ownerId, {
			title: "MARKER_UNDATED_1_HU979 Ramen crawl",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		makeEvent("undated-2", ownerId, {
			title: "MARKER_UNDATED_2_HU979 Botanical garden picnic",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		// Past (default sort orders past dates chronologically)
		makeEvent("past-1", ownerId, {
			title: "MARKER_PAST_1_HU979 Winter cinema night",
			startDate: relativeDay(-20, 17),
			endDate: relativeDay(-20, 21),
		}),
		makeEvent("past-2", ownerId, {
			title: "MARKER_PAST_2_HU979 Board game marathon",
			startDate: relativeDay(-14, 19),
			endDate: relativeDay(-14, 22),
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

async function settleCards(groups: GroupsProbe | null): Promise<void> {
	if (!groups) return;
	await groups.updateComplete;
	const cards = [
		...(groups.shadowRoot?.querySelectorAll<CardProbe>("planu-event-card") ??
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
	events: StoredEvent[],
	ownerId = uniqueOwnerId(),
	openPast = true,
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
	const groups =
		view.shadowRoot?.querySelector<GroupsProbe>("planu-event-groups") ?? null;
	await groups?.updateComplete;
	if (openPast && groups) {
		const details =
			groups.shadowRoot?.querySelector<DetailsProbe>("wa-details");
		if (details) {
			details.open = true;
			if (details.updateComplete) await details.updateComplete;
		}
	}
	await settleCards(groups);
	return view;
}

async function updateEvents(
	view: ViewProbe,
	events: StoredEvent[],
): Promise<void> {
	view.eventsSnapshot = { status: "ready", events };
	await view.updateComplete;
	const groups =
		view.shadowRoot?.querySelector<GroupsProbe>("planu-event-groups") ?? null;
	await settleCards(groups);
}

function getGroups(view: ViewProbe): GroupsProbe | null {
	return (
		view.shadowRoot?.querySelector<GroupsProbe>("planu-event-groups") ?? null
	);
}

function getHeadings(groups: GroupsProbe | null): HTMLElement[] {
	return [
		...(groups?.shadowRoot?.querySelectorAll<HTMLElement>(
			'h2:not([aria-hidden="true"])',
		) ?? []),
	];
}

function getHeadingByText(
	groups: GroupsProbe | null,
	prefix: string,
): HTMLElement | null {
	return (
		getHeadings(groups).find((h) => h.textContent?.trim().startsWith(prefix)) ??
		null
	);
}

function getCards(groups: GroupsProbe | null): CardProbe[] {
	return [
		...(groups?.shadowRoot?.querySelectorAll<CardProbe>("planu-event-card") ??
			[]),
	];
}

function getCardById(groups: GroupsProbe | null, id: string): CardProbe | null {
	return getCards(groups).find((card) => card.event.id === id) ?? null;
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

function cardInnerRect(card: CardProbe): DOMRect {
	const waCard = card.shadowRoot?.querySelector("wa-card");
	return (waCard ?? card).getBoundingClientRect();
}

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem("planu.events.view");
	localStorage.removeItem("planu.events.sort");
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("between 768px and 1279px the listing is one column of cards at most 600px wide", async () => {
	for (const [width, height] of [
		[768, 900],
		[1024, 768],
		[1279, 800],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(fullSectionsEvents(ownerId), ownerId, true);
		const groups = getGroups(view);
		const cards = getCards(groups);

		expect(cards, `${width}px card count`).toHaveLength(10);
		expect(
			getHeadings(groups).map((h) => h.textContent?.trim()),
			`${width}px headings`,
		).toEqual([
			"Next up",
			"Ending soon",
			"Upcoming",
			"Not planned yet (2)",
			"Past",
		]);

		for (const card of cards) {
			const rect = card.getBoundingClientRect();
			expect(card.checkVisibility(), `${width}px ${card.event.id}`).toBe(true);
			expect(
				rect.width,
				`${width}px ${card.event.id} min width`,
			).toBeGreaterThan(0);
			expect(
				rect.width,
				`${width}px ${card.event.id} max width <= 600`,
			).toBeLessThanOrEqual(602);
		}

		// "Next up" and "Ending soon" stay stacked vertically, not side-by-side.
		const nextHeading = getHeadingByText(groups, "Next up");
		const endingHeading = getHeadingByText(groups, "Ending soon");
		const nextCard = getCardById(groups, "next-1");
		expect(nextHeading).not.toBeNull();
		expect(endingHeading).not.toBeNull();
		expect(nextCard).not.toBeNull();
		const nextHeadingRect = nextHeading?.getBoundingClientRect() as DOMRect;
		const endingHeadingRect = endingHeading?.getBoundingClientRect() as DOMRect;
		const nextCardRect = nextCard?.getBoundingClientRect() as DOMRect;
		expect(
			endingHeadingRect.top,
			`${width}px ending below next`,
		).toBeGreaterThanOrEqual(nextCardRect.bottom - 1);
		expect(
			Math.abs(endingHeadingRect.left - nextHeadingRect.left),
			`${width}px ending aligned with next`,
		).toBeLessThanOrEqual(4);

		// Every card in non-folded sections shares one column left edge.
		const mainStreamIds = [
			"next-1",
			"ending-1",
			"ending-2",
			"upcoming-1",
			"upcoming-2",
			"upcoming-3",
			"undated-1",
			"undated-2",
		];
		for (const id of mainStreamIds) {
			const rect = getCardById(groups, id)?.getBoundingClientRect() as DOMRect;
			expect(
				Math.abs(rect.left - nextCardRect.left),
				`${width}px ${id} single column left`,
			).toBeLessThanOrEqual(4);
		}

		// Cards inside every multi-card section stack vertically.
		for (const pair of [
			["ending-1", "ending-2"],
			["upcoming-1", "upcoming-2"],
			["upcoming-2", "upcoming-3"],
			["undated-1", "undated-2"],
			["past-1", "past-2"],
		] as const) {
			const first = getCardById(
				groups,
				pair[0],
			)?.getBoundingClientRect() as DOMRect;
			const second = getCardById(
				groups,
				pair[1],
			)?.getBoundingClientRect() as DOMRect;
			expect(
				second.top,
				`${width}px ${pair[1]} below ${pair[0]}`,
			).toBeGreaterThanOrEqual(first.bottom - 1);
			expect(
				Math.abs(second.left - first.left),
				`${width}px ${pair[1]} same left as ${pair[0]}`,
			).toBeLessThanOrEqual(4);
		}

		// From 1024px the filter rail sits on the left and cards stay beside it.
		if (width >= 1024) {
			const rail = findFilterRail(view);
			expect(rail, `${width}px rail`).not.toBeNull();
			const railRect = rail?.getBoundingClientRect() as DOMRect;
			expect(
				nextCardRect.left,
				`${width}px list right of rail`,
			).toBeGreaterThanOrEqual(railRect.right - 2);
		}

		expect(
			document.documentElement.scrollWidth,
			`${width}px no overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
});

test("from 1280px Next up and Ending soon are paired at the top beside the filter rail", async () => {
	for (const [width, height] of [
		[1280, 800],
		[1440, 900],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(fullSectionsEvents(ownerId), ownerId, true);
		const rail = findFilterRail(view);
		const groups = getGroups(view);

		expect(rail, `${width}px rail`).not.toBeNull();
		expect(groups, `${width}px groups`).not.toBeNull();

		const railRect = rail?.getBoundingClientRect() as DOMRect;
		const groupsRect = groups?.getBoundingClientRect() as DOMRect;
		expect(
			groupsRect.left,
			`${width}px listing beside rail`,
		).toBeGreaterThanOrEqual(railRect.right - 2);

		const nextHeading = getHeadingByText(groups, "Next up");
		const endingHeading = getHeadingByText(groups, "Ending soon");
		const upcomingHeading = getHeadingByText(groups, "Upcoming");
		const nextCard = getCardById(groups, "next-1");
		const endingCard1 = getCardById(groups, "ending-1");
		const endingCard2 = getCardById(groups, "ending-2");

		const nextHeadingRect = nextHeading?.getBoundingClientRect() as DOMRect;
		const endingHeadingRect = endingHeading?.getBoundingClientRect() as DOMRect;
		const upcomingHeadingRect =
			upcomingHeading?.getBoundingClientRect() as DOMRect;
		const nextCardRect = nextCard?.getBoundingClientRect() as DOMRect;
		const endingCard1Rect = endingCard1?.getBoundingClientRect() as DOMRect;
		const endingCard2Rect = endingCard2?.getBoundingClientRect() as DOMRect;

		// Headings share the top row, with Ending soon to the right of Next up.
		expect(
			Math.abs(nextHeadingRect.top - endingHeadingRect.top),
			`${width}px top headings aligned`,
		).toBeLessThanOrEqual(8);
		expect(
			endingHeadingRect.left,
			`${width}px ending heading right of next card`,
		).toBeGreaterThanOrEqual(nextCardRect.right - 1);

		// First cards are side-by-side near the top, above Upcoming.
		expect(
			endingCard1Rect.left,
			`${width}px ending card right of next card`,
		).toBeGreaterThanOrEqual(nextCardRect.right - 2);
		expect(
			Math.abs(nextCardRect.top - endingCard1Rect.top),
			`${width}px spotlight cards aligned at top`,
		).toBeLessThanOrEqual(24);
		expect(
			upcomingHeadingRect.top,
			`${width}px upcoming below next`,
		).toBeGreaterThanOrEqual(nextCardRect.bottom - 1);
		expect(
			upcomingHeadingRect.top,
			`${width}px upcoming below ending`,
		).toBeGreaterThanOrEqual(endingCard2Rect.bottom - 1);

		// Spotlight columns stay within the 600px card cap.
		expect(
			nextCardRect.width,
			`${width}px next card <= 600`,
		).toBeLessThanOrEqual(602);
		expect(
			endingCard1Rect.width,
			`${width}px ending card <= 600`,
		).toBeLessThanOrEqual(602);

		expect(
			document.documentElement.scrollWidth,
			`${width}px no overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
});

test("at 1280px Next up does not stretch when Ending soon is taller", async () => {
	await setViewport(1280, 800);
	const ownerId = uniqueOwnerId();
	const nextEvent = makeEvent("next-short", ownerId, {
		title: "MARKER_SHORT_NEXT_HU979 Quick coffee",
		startDate: relativeDay(2, 10),
		endDate: relativeDay(2, 11),
	});
	const ending1 = makeEvent("end-a", ownerId, {
		title: "MARKER_END_A_HU979 Photo show",
		startDate: relativeDay(-2, 10),
		endDate: relativeDay(2, 20),
	});
	const ending2 = makeEvent("end-b", ownerId, {
		title: "MARKER_END_B_HU979 Craft fair",
		location: "Old Quarter",
		tags: ["market"],
		startDate: relativeDay(-1, 10),
		endDate: relativeDay(4, 20),
	});
	const ending3 = makeEvent("end-c", ownerId, {
		title: "MARKER_END_C_HU979 Open studios",
		location: "River Street 8",
		tags: ["art", "weekend"],
		startDate: relativeDay(-1, 10),
		endDate: relativeDay(6, 20),
	});

	const view = await mountView([nextEvent, ending1], ownerId, false);
	const groups = getGroups(view);
	const nextBefore = getCardById(groups, "next-short") as CardProbe;
	const endBefore = getCardById(groups, "end-a") as CardProbe;
	const nextRectBefore = nextBefore.getBoundingClientRect();
	const nextInnerBefore = cardInnerRect(nextBefore);
	const endRectBefore = endBefore.getBoundingClientRect();

	// Confirm the two columns are actually paired before comparing heights.
	expect(endRectBefore.left).toBeGreaterThanOrEqual(nextRectBefore.right - 2);

	await updateEvents(view, [nextEvent, ending1, ending2, ending3]);
	const nextAfter = getCardById(groups, "next-short") as CardProbe;
	const endLast = getCardById(groups, "end-c") as CardProbe;
	const nextRectAfter = nextAfter.getBoundingClientRect();
	const nextInnerAfter = cardInnerRect(nextAfter);
	const endLastRect = endLast.getBoundingClientRect();

	expect(endLastRect.bottom).toBeGreaterThan(nextRectAfter.bottom + 100);
	expect(
		Math.abs(nextRectAfter.height - nextRectBefore.height),
	).toBeLessThanOrEqual(2);
	expect(
		Math.abs(nextInnerAfter.height - nextInnerBefore.height),
	).toBeLessThanOrEqual(2);
});

test("at 1280px Ending soon does not stretch when Next up is taller", async () => {
	await setViewport(1280, 800);
	const ownerId = uniqueOwnerId();
	const shortNext = makeEvent("next-var", ownerId, {
		title: "Short coffee",
		startDate: relativeDay(2, 10),
		endDate: relativeDay(2, 11),
	});
	const tallNext = makeEvent("next-var", ownerId, {
		title: "MARKER_TALL_NEXT_HU979 Jazz and tapas night at the garden",
		description:
			"A long evening of live music under the orange trees with several bands playing acoustic sets until late into the night.",
		location:
			"Cultural Center Rooftop Courtyard, Calle de las Flores 42, Seville",
		imageUrl: COVER_SVG,
		tags: ["music", "outdoor", "food", "weekend"],
		startDate: relativeDay(2, 20),
		endDate: relativeDay(2, 23),
	});
	const bareEnding = makeEvent("end-short", ownerId, {
		title: "MARKER_SHORT_END_HU979 Exhibit",
		startDate: relativeDay(-2, 10),
		endDate: relativeDay(3, 20),
	});

	const view = await mountView([shortNext, bareEnding], ownerId, false);
	const groups = getGroups(view);
	const endBefore = getCardById(groups, "end-short") as CardProbe;
	const endRectBefore = endBefore.getBoundingClientRect();
	const endInnerBefore = cardInnerRect(endBefore);
	const shortNextRect = (
		getCardById(groups, "next-var") as CardProbe
	).getBoundingClientRect();

	// Confirm the two columns are actually paired before comparing heights.
	expect(endRectBefore.left).toBeGreaterThanOrEqual(shortNextRect.right - 2);

	await updateEvents(view, [tallNext, bareEnding]);
	const endAfter = getCardById(groups, "end-short") as CardProbe;
	const tallNextRect = (
		getCardById(groups, "next-var") as CardProbe
	).getBoundingClientRect();
	const endRectAfter = endAfter.getBoundingClientRect();
	const endInnerAfter = cardInnerRect(endAfter);

	expect(tallNextRect.height).toBeGreaterThan(endRectAfter.height + 20);
	expect(
		Math.abs(endRectAfter.height - endRectBefore.height),
	).toBeLessThanOrEqual(2);
	expect(
		Math.abs(endInnerAfter.height - endInnerBefore.height),
	).toBeLessThanOrEqual(2);
});

test("from 1280px Upcoming, Not planned yet and Past use a two-column grid", async () => {
	for (const [width, height] of [
		[1280, 800],
		[1440, 900],
	] as const) {
		document.body.replaceChildren();
		await setViewport(width, height);
		const ownerId = uniqueOwnerId();
		const view = await mountView(fullSectionsEvents(ownerId), ownerId, true);
		const groups = getGroups(view);

		const up1 = getCardById(
			groups,
			"upcoming-1",
		)?.getBoundingClientRect() as DOMRect;
		const up2 = getCardById(
			groups,
			"upcoming-2",
		)?.getBoundingClientRect() as DOMRect;
		const up3 = getCardById(
			groups,
			"upcoming-3",
		)?.getBoundingClientRect() as DOMRect;
		const und1 = getCardById(
			groups,
			"undated-1",
		)?.getBoundingClientRect() as DOMRect;
		const und2 = getCardById(
			groups,
			"undated-2",
		)?.getBoundingClientRect() as DOMRect;
		const past1 = getCardById(
			groups,
			"past-1",
		)?.getBoundingClientRect() as DOMRect;
		const past2 = getCardById(
			groups,
			"past-2",
		)?.getBoundingClientRect() as DOMRect;
		const undHeading = getHeadingByText(
			groups,
			"Not planned yet",
		)?.getBoundingClientRect() as DOMRect;
		const pastHeading = getHeadingByText(
			groups,
			"Past",
		)?.getBoundingClientRect() as DOMRect;

		// Upcoming: 2 columns, card 3 starts the second row under card 1.
		expect(
			Math.abs(up1.top - up2.top),
			`${width}px up row 1`,
		).toBeLessThanOrEqual(4);
		expect(up2.left, `${width}px up2 right of up1`).toBeGreaterThanOrEqual(
			up1.right - 2,
		);
		expect(
			Math.abs(up1.width - up2.width),
			`${width}px up widths`,
		).toBeLessThanOrEqual(4);
		expect(up3.top, `${width}px up3 row 2`).toBeGreaterThanOrEqual(
			up1.bottom - 1,
		);
		expect(
			Math.abs(up3.left - up1.left),
			`${width}px up3 col 1`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(up3.width - up1.width),
			`${width}px up3 width`,
		).toBeLessThanOrEqual(4);

		// Not planned yet shares the exact same two grid columns.
		expect(
			undHeading.top,
			`${width}px undated below upcoming`,
		).toBeGreaterThanOrEqual(up3.bottom - 1);
		expect(
			Math.abs(und1.top - und2.top),
			`${width}px und row 1`,
		).toBeLessThanOrEqual(4);
		expect(und2.left, `${width}px und2 right of und1`).toBeGreaterThanOrEqual(
			und1.right - 2,
		);
		expect(
			Math.abs(und1.left - up1.left),
			`${width}px und1 col 1`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(und2.left - up2.left),
			`${width}px und2 col 2`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(und1.width - up1.width),
			`${width}px und1 width`,
		).toBeLessThanOrEqual(4);
		expect(
			Math.abs(und2.width - up2.width),
			`${width}px und2 width`,
		).toBeLessThanOrEqual(4);

		// Past (when open) renders two columns within the same horizontal span.
		expect(
			pastHeading.top,
			`${width}px past below undated`,
		).toBeGreaterThanOrEqual(und1.bottom - 1);
		expect(
			Math.abs(past1.top - past2.top),
			`${width}px past row 1`,
		).toBeLessThanOrEqual(4);
		expect(
			past2.left,
			`${width}px past2 right of past1`,
		).toBeGreaterThanOrEqual(past1.right - 2);
		expect(
			Math.abs(past1.width - past2.width),
			`${width}px past widths`,
		).toBeLessThanOrEqual(4);
		expect(past1.left, `${width}px past1 within grid`).toBeGreaterThanOrEqual(
			up1.left - 4,
		);
		expect(past2.right, `${width}px past2 within grid`).toBeLessThanOrEqual(
			up2.right + 4,
		);
	}
});

test("DOM, reading and keyboard order follow the section order at 1280px", async () => {
	await setViewport(1280, 800);
	const ownerId = uniqueOwnerId();
	const view = await mountView(fullSectionsEvents(ownerId), ownerId, true);
	const groups = getGroups(view);
	const root = groups?.shadowRoot as ShadowRoot;

	const headings = getHeadings(groups);
	expect(headings.map((h) => h.textContent?.trim())).toEqual([
		"Next up",
		"Ending soon",
		"Upcoming",
		"Not planned yet (2)",
		"Past",
	]);

	// Cards appear in DOM in exact section order.
	const cards = getCards(groups);
	expect(cards.map((card) => card.event.id)).toEqual([
		"next-1",
		"ending-1",
		"ending-2",
		"upcoming-1",
		"upcoming-2",
		"upcoming-3",
		"undated-1",
		"undated-2",
		"past-1",
		"past-2",
	]);

	// Every Next up node precedes Ending soon in DOM so screen readers read Next up first.
	const nextCard = getCardById(groups, "next-1") as CardProbe;
	const endingHeading = getHeadingByText(groups, "Ending soon") as HTMLElement;
	const upcomingHeading = getHeadingByText(groups, "Upcoming") as HTMLElement;
	const undatedHeading = getHeadingByText(
		groups,
		"Not planned yet",
	) as HTMLElement;
	const pastHeading = getHeadingByText(groups, "Past") as HTMLElement;
	const pastDetails = root.querySelector("wa-details") as DetailsProbe;
	const pastCard1 = getCardById(groups, "past-1") as CardProbe;

	expect(followsInDom(headings[0] as HTMLElement, nextCard)).toBe(true);
	expect(followsInDom(nextCard, endingHeading)).toBe(true);
	expect(
		followsInDom(endingHeading, getCardById(groups, "ending-2") as CardProbe),
	).toBe(true);
	expect(
		followsInDom(getCardById(groups, "ending-2") as CardProbe, upcomingHeading),
	).toBe(true);
	expect(
		followsInDom(
			getCardById(groups, "upcoming-3") as CardProbe,
			undatedHeading,
		),
	).toBe(true);
	expect(
		followsInDom(getCardById(groups, "undated-2") as CardProbe, pastHeading),
	).toBe(true);
	expect(followsInDom(pastHeading, pastDetails)).toBe(true);
	expect(followsInDom(pastDetails, pastCard1)).toBe(true);

	// No CSS `order` overrides or positive tabindex scrambling focus order.
	for (const heading of headings) {
		expect(hasNonZeroOrder(heading, root), heading.textContent ?? "").toBe(
			false,
		);
	}
	for (const card of cards) {
		expect(hasNonZeroOrder(card, root), card.event.id).toBe(false);
		const openLink =
			card.shadowRoot?.querySelector<HTMLAnchorElement>("a.open");
		expect(openLink, card.event.id).not.toBeNull();
		expect(openLink?.tabIndex ?? 0, card.event.id).toBeLessThanOrEqual(0);
	}

	// Keyboard link sequence matches section order (and visual left-to-right at 1280px).
	const linkOrder = cards.map((card) =>
		card.shadowRoot?.querySelector("a.open")?.textContent?.trim(),
	);
	expect(linkOrder).toEqual([
		"MARKER_NEXT_HU979 Jazz and tapas night",
		"MARKER_ENDING_1_HU979 Analog photo retrospective",
		"MARKER_ENDING_2_HU979 Ceramic street fair",
		"MARKER_UPCOMING_1_HU979 Sourdough bread workshop",
		"MARKER_UPCOMING_2_HU979 Sunday vinyl market",
		"MARKER_UPCOMING_3_HU979 Graphic design meetup",
		"MARKER_UNDATED_1_HU979 Ramen crawl",
		"MARKER_UNDATED_2_HU979 Botanical garden picnic",
		"MARKER_PAST_1_HU979 Winter cinema night",
		"MARKER_PAST_2_HU979 Board game marathon",
	]);

	// Visual pairing matches left-to-right reading order at 1280px.
	const nextHeadingRect = (headings[0] as HTMLElement).getBoundingClientRect();
	const endingHeadingRect = endingHeading.getBoundingClientRect();
	expect(
		Math.abs(nextHeadingRect.top - endingHeadingRect.top),
	).toBeLessThanOrEqual(8);
	expect(endingHeadingRect.left).toBeGreaterThanOrEqual(
		nextCard.getBoundingClientRect().right - 1,
	);
});

test("resizing between 1279px and 1280px switches cleanly between one and two columns", async () => {
	await setViewport(1279, 800);
	const ownerId = uniqueOwnerId();
	const view = await mountView(fullSectionsEvents(ownerId), ownerId, true);
	const groups = getGroups(view);

	const nextAt1279 = getCardById(
		groups,
		"next-1",
	)?.getBoundingClientRect() as DOMRect;
	const endAt1279 = getHeadingByText(
		groups,
		"Ending soon",
	)?.getBoundingClientRect() as DOMRect;
	expect(nextAt1279.width).toBeLessThanOrEqual(602);
	expect(endAt1279.top).toBeGreaterThanOrEqual(nextAt1279.bottom - 1);

	await setViewport(1280, 800);
	await settleCards(groups);
	const nextAt1280 = getCardById(
		groups,
		"next-1",
	)?.getBoundingClientRect() as DOMRect;
	const endAt1280 = getCardById(
		groups,
		"ending-1",
	)?.getBoundingClientRect() as DOMRect;
	const up1At1280 = getCardById(
		groups,
		"upcoming-1",
	)?.getBoundingClientRect() as DOMRect;
	const up2At1280 = getCardById(
		groups,
		"upcoming-2",
	)?.getBoundingClientRect() as DOMRect;
	expect(endAt1280.left).toBeGreaterThanOrEqual(nextAt1280.right - 2);
	expect(Math.abs(up1At1280.top - up2At1280.top)).toBeLessThanOrEqual(4);
	expect(up2At1280.left).toBeGreaterThanOrEqual(up1At1280.right - 2);

	await setViewport(1279, 800);
	await settleCards(groups);
	const nextBack = getCardById(
		groups,
		"next-1",
	)?.getBoundingClientRect() as DOMRect;
	const endBack = getHeadingByText(
		groups,
		"Ending soon",
	)?.getBoundingClientRect() as DOMRect;
	expect(nextBack.width).toBeLessThanOrEqual(602);
	expect(endBack.top).toBeGreaterThanOrEqual(nextBack.bottom - 1);
});

test("no horizontal overflow at 320px with all sections open", async () => {
	await setViewport(320, 640);
	const ownerId = uniqueOwnerId();
	const events = fullSectionsEvents(ownerId);
	const view = await mountView(events, ownerId, true);
	const groups = getGroups(view);
	const cards = getCards(groups);

	expect(cards).toHaveLength(10);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
		document.documentElement.clientWidth,
	);
	expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth + 1);
	for (const card of cards) {
		const rect = card.getBoundingClientRect();
		expect(rect.left, card.event.id).toBeGreaterThanOrEqual(-1);
		expect(rect.right, card.event.id).toBeLessThanOrEqual(321);
	}
});
