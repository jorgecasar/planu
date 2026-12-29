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
const VIEW_KEY = "planu.events.view";

type ViewProbe = HTMLElement & {
	eventsSnapshot: unknown;
	user: unknown;
	updateComplete: Promise<unknown>;
};

type CalendarProbe = HTMLElement & {
	events: StoredEvent[];
	updateComplete: Promise<unknown>;
};

type RadioGroupProbe = HTMLElement & {
	value: string;
	updateComplete: Promise<unknown>;
};

let nextOwnerSeq = 0;

function uniqueOwnerId(): string {
	nextOwnerSeq += 1;
	return `u-views-cal-${nextOwnerSeq}`;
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

function calendarSampleEvents(ownerId: string): StoredEvent[] {
	return [
		makeEvent("cal-long", ownerId, {
			title:
				"MARKER_CAL_LONG_HU1200 Annual neighborhood music, food and outdoor cinema festival",
			tags: ["music"],
			startDate: relativeDay(2, 10),
			endDate: relativeDay(2, 13),
		}),
		makeEvent("cal-multi", ownerId, {
			title: "MARKER_CAL_MULTI_HU1200 Three-day design conference",
			tags: ["design"],
			startDate: relativeDay(4, 9),
			endDate: relativeDay(6, 18),
		}),
		makeEvent("cal-undated", ownerId, {
			title: "MARKER_CAL_UNDATED_HU1200 Unscheduled meetup",
			tags: ["community"],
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

async function setViewport(width: number, height: number): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
	await settle();
	await nextFrames();
}

async function mountView(
	storedView: string | null,
	events: StoredEvent[],
	ownerId = uniqueOwnerId(),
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
	const filters = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("planu-event-filters");
	await filters?.updateComplete;

	const calendar =
		view.shadowRoot?.querySelector<CalendarProbe>("planu-calendar-view") ??
		null;
	await calendar?.updateComplete;
	await nextFrames();

	return view;
}

function getCalendar(view: ViewProbe): CalendarProbe | null {
	return (
		view.shadowRoot?.querySelector<CalendarProbe>("planu-calendar-view") ?? null
	);
}

function getMainSlot(view: ViewProbe): HTMLElement | null {
	return (
		view.shadowRoot?.querySelector<HTMLElement>("planu-calendar-view")
			?.parentElement ?? null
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

afterEach(async () => {
	document.body.replaceChildren();
	localStorage.removeItem(VIEW_KEY);
	localStorage.removeItem("planu.events.sort");
	window.scrollTo(0, 0);
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("view switcher offers only cards and calendar, and stored agenda resolves to cards", async () => {
	const ownerId = uniqueOwnerId();
	const view = await mountView(
		"agenda",
		calendarSampleEvents(ownerId),
		ownerId,
	);
	const group = view.shadowRoot?.querySelector<RadioGroupProbe>(
		"wa-radio-group.views",
	);
	expect(group).not.toBeNull();
	const values = [...(group?.querySelectorAll("wa-radio") ?? [])].map((radio) =>
		radio.getAttribute("value"),
	);

	expect(values).toEqual(["grid", "calendar"]);
	expect(group?.value).toBe("grid");
	expect(view.shadowRoot?.querySelector("planu-agenda-view")).toBeNull();
	expect(view.shadowRoot?.querySelector("planu-event-groups")).not.toBeNull();
	expect(
		view.shadowRoot?.querySelector('planu-calendar-export[mode="agenda"]'),
	).not.toBeNull();
});

test("search and filters keep working in cards and calendar views", async () => {
	const ownerId = uniqueOwnerId();
	const events = calendarSampleEvents(ownerId);
	const view = await mountView("grid", events, ownerId);

	view.shadowRoot?.querySelector("planu-event-filters")?.dispatchEvent(
		new CustomEvent("planu-filters-change", {
			detail: {
				searchTerm: "MARKER_CAL_MULTI_HU1200",
				ownership: "all",
				tags: [],
			},
		}),
	);
	await view.updateComplete;

	const groups = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("planu-event-groups");
	expect(groups).not.toBeNull();
	await groups?.updateComplete;
	const cards = [
		...(groups?.shadowRoot?.querySelectorAll<
			HTMLElement & { event: StoredEvent }
		>("planu-event-card") ?? []),
	];
	expect(cards.map((card) => card.event.id)).toEqual(["cal-multi"]);

	const switcher = view.shadowRoot?.querySelector<RadioGroupProbe>(
		"wa-radio-group.views",
	);
	if (!switcher) throw new Error("view switcher missing");
	switcher.value = "calendar";
	switcher.dispatchEvent(new Event("change"));
	await view.updateComplete;

	const calendar = getCalendar(view);
	expect(calendar).not.toBeNull();
	expect(calendar?.events.map((event) => event.id)).toEqual(["cal-multi"]);
});

test("below 1280px calendar fits beside the rail without overflow", async () => {
	for (const [width, height] of [
		[1024, 768],
		[1279, 800],
	] as const) {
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
});

test("from 1280px calendar uses the rail remainder without overflow", async () => {
	for (const [width, height] of [
		[1280, 800],
		[1440, 900],
	] as const) {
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
