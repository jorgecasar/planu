import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
		// Go whenever you like (open periods with no chosen day)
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
		// Dated plans of the month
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
		for (const details of groups.shadowRoot?.querySelectorAll<DetailsProbe>(
			"wa-details",
		) ?? []) {
			if (details.open) continue;
			// A fold animates open: measuring before it ends reads a moving layout.
			const shown = new Promise((resolve) => {
				details.addEventListener("wa-after-show", resolve, { once: true });
			});
			details.open = true;
			await shown;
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

// Early in a month, so every upcoming fixture falls in the same month section.
beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(2026, 5, 1, 12));
});

afterEach(async () => {
	vi.useRealTimers();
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
			"June 2026",
			"Go whenever you like",
			"Ideas with no date",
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

		// "Next up" and the month stay stacked vertically, not side-by-side.
		const nextHeading = getHeadingByText(groups, "Next up");
		const endingHeading = getHeadingByText(groups, "June 2026");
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

		// "Next up" starts at the same left margin as its section title (#1345).
		expect(
			Math.abs(nextCardRect.left - nextHeadingRect.left),
			`${width}px next-1 aligned with Next up heading`,
		).toBeLessThanOrEqual(4);

		// Dated cards keep one shared column left edge.
		const datedIds = [
			"ending-1",
			"ending-2",
			"upcoming-1",
			"upcoming-2",
			"upcoming-3",
		];
		const datedLeft = (
			getCardById(groups, "ending-1") as CardProbe
		).getBoundingClientRect().left;
		for (const id of datedIds) {
			const rect = (
				getCardById(groups, id) as CardProbe
			).getBoundingClientRect();
			expect(
				Math.abs(rect.left - datedLeft),
				`${width}px ${id} dated column left`,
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

test("from 1280px Next up leads the list beside the filter rail, with the month below", async () => {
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

		const monthHeading = getHeadingByText(groups, "June 2026");
		const monthHeadingRect = monthHeading?.getBoundingClientRect() as DOMRect;
		const nextCard = getCardById(groups, "next-1");
		const nextCardRect = nextCard?.getBoundingClientRect() as DOMRect;

		expect(
			monthHeadingRect.top,
			`${width}px month below next`,
		).toBeGreaterThanOrEqual(nextCardRect.bottom - 1);
		expect(
			nextCardRect.width,
			`${width}px next card <= 600`,
		).toBeLessThanOrEqual(602);

		expect(
			document.documentElement.scrollWidth,
			`${width}px no overflow`,
		).toBeLessThanOrEqual(document.documentElement.clientWidth);
	}
});

for (const [short, tall] of [
	["left", "right"],
	["right", "left"],
] as const) {
	test(`at 1280px the ${short} card does not stretch when the ${tall} one is taller`, async () => {
		await setViewport(1280, 800);
		const ownerId = uniqueOwnerId();
		// «Go whenever you like» orders by end: the sooner one sits on the left.
		const at = (side: "left" | "right", overrides: Partial<StoredEvent>) =>
			makeEvent(side, ownerId, {
				startDate: relativeDay(side === "left" ? -2 : -1, 10),
				endDate: relativeDay(side === "left" ? 2 : 4, 20),
				...overrides,
			});
		const bare = at(short, { title: "Exhibit" });
		const rich = at(tall, {
			title: "MARKER_TALL_HU979 Jazz and tapas night at the garden",
			location: "Cultural Center Rooftop Courtyard, Calle de las Flores 42",
			imageUrl: COVER_SVG,
			tags: ["music", "outdoor", "food", "weekend"],
		});

		const view = await mountView(
			[bare, at(tall, { title: "Plain" })],
			ownerId,
			false,
		);
		const groups = getGroups(view);
		const before = getCardById(groups, short) as CardProbe;
		const rectBefore = before.getBoundingClientRect();
		const innerBefore = cardInnerRect(before);

		await updateEvents(view, [bare, rich]);
		const after = getCardById(groups, short) as CardProbe;
		const rectAfter = after.getBoundingClientRect();
		const tallRect = (
			getCardById(groups, tall) as CardProbe
		).getBoundingClientRect();

		expect(Math.abs(rectAfter.top - tallRect.top)).toBeLessThanOrEqual(2);
		expect(tallRect.height).toBeGreaterThan(rectAfter.height + 20);
		expect(Math.abs(rectAfter.height - rectBefore.height)).toBeLessThanOrEqual(
			2,
		);
		expect(
			Math.abs(cardInnerRect(after).height - innerBefore.height),
		).toBeLessThanOrEqual(2);
	});
}

test("from 1280px the month, the ideas and Past use a two-column grid", async () => {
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
			"Ideas with no date",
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

		// The ideas sit in their fold: two columns, no date column (#1345).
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
		// Ideas have no date beside them: cards start at the grid inner edge.
		const undGrid = groups?.shadowRoot
			?.querySelector("section.undated .grid")
			?.getBoundingClientRect() as DOMRect;
		expect(
			Math.abs(und1.left - undGrid.left),
			`${width}px und1 aligned with ideas grid`,
		).toBeLessThanOrEqual(4);
		expect(und2.right, `${width}px und2 within grid`).toBeLessThanOrEqual(
			up2.right + 4,
		);
		expect(
			Math.abs(und1.width - und2.width),
			`${width}px und widths`,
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
		"June 2026",
		"Go whenever you like",
		"Ideas with no date",
		"Past",
	]);

	// Cards appear in DOM in exact section order.
	const cards = getCards(groups);
	expect(cards.map((card) => card.event.id)).toEqual([
		"next-1",
		"upcoming-1",
		"upcoming-2",
		"upcoming-3",
		"ending-1",
		"ending-2",
		"undated-1",
		"undated-2",
		"past-1",
		"past-2",
	]);

	// Every Next up node precedes the month so screen readers read Next up first.
	const nextCard = getCardById(groups, "next-1") as CardProbe;
	const monthHeading = getHeadingByText(groups, "June 2026") as HTMLElement;
	const anytimeHeading = getHeadingByText(
		groups,
		"Go whenever you like",
	) as HTMLElement;
	const undatedHeading = getHeadingByText(
		groups,
		"Ideas with no date",
	) as HTMLElement;
	const pastHeading = getHeadingByText(groups, "Past") as HTMLElement;
	const pastDetails = root.querySelector(
		"section.past wa-details",
	) as DetailsProbe;
	const pastCard1 = getCardById(groups, "past-1") as CardProbe;

	expect(followsInDom(headings[0] as HTMLElement, nextCard)).toBe(true);
	expect(followsInDom(nextCard, monthHeading)).toBe(true);
	expect(
		followsInDom(monthHeading, getCardById(groups, "upcoming-3") as CardProbe),
	).toBe(true);
	expect(
		followsInDom(
			getCardById(groups, "upcoming-3") as CardProbe,
			anytimeHeading,
		),
	).toBe(true);
	expect(
		followsInDom(getCardById(groups, "ending-2") as CardProbe, undatedHeading),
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
		"MARKER_UPCOMING_1_HU979 Sourdough bread workshop",
		"MARKER_UPCOMING_2_HU979 Sunday vinyl market",
		"MARKER_UPCOMING_3_HU979 Graphic design meetup",
		"MARKER_ENDING_1_HU979 Analog photo retrospective",
		"MARKER_ENDING_2_HU979 Ceramic street fair",
		"MARKER_UNDATED_1_HU979 Ramen crawl",
		"MARKER_UNDATED_2_HU979 Botanical garden picnic",
		"MARKER_PAST_1_HU979 Winter cinema night",
		"MARKER_PAST_2_HU979 Board game marathon",
	]);

	// The visual order matches the reading order at 1280px.
	expect(monthHeading.getBoundingClientRect().top).toBeGreaterThanOrEqual(
		nextCard.getBoundingClientRect().bottom - 1,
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
		"June 2026",
	)?.getBoundingClientRect() as DOMRect;
	expect(nextAt1279.width).toBeLessThanOrEqual(602);
	expect(endAt1279.top).toBeGreaterThanOrEqual(nextAt1279.bottom - 1);

	await setViewport(1280, 800);
	await settleCards(groups);
	const nextAt1280 = getCardById(
		groups,
		"next-1",
	)?.getBoundingClientRect() as DOMRect;
	const endAt1280 = getHeadingByText(
		groups,
		"June 2026",
	)?.getBoundingClientRect() as DOMRect;
	const up1At1280 = getCardById(
		groups,
		"upcoming-1",
	)?.getBoundingClientRect() as DOMRect;
	const up2At1280 = getCardById(
		groups,
		"upcoming-2",
	)?.getBoundingClientRect() as DOMRect;
	expect(endAt1280.top).toBeGreaterThanOrEqual(nextAt1280.bottom - 1);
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
		"June 2026",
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
