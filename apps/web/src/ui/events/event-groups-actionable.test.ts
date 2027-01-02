import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./events-view.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventGroups } from "./event-groups.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const at = (year: number, month: number, day: number, hour = 12) =>
	new Date(year, month - 1, day, hour);

const NOW = at(2026, 12, 20, 15);

type ViewProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
	eventsSnapshot: { status: "ready"; events: StoredEvent[] };
	user: { uid: string };
};

type DetailsEl = HTMLElement & { open: boolean };

const stored = (
	id: string,
	title: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent => ({
	id,
	title,
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "MARKER_OWNER_HU1201",
	memberIds: ["MARKER_OWNER_HU1201"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const mounted: HTMLElement[] = [];

beforeEach(() => {
	localStorage.removeItem("planu.events.view");
	localStorage.removeItem("planu.events.sort");
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	for (const node of mounted.splice(0)) node.remove();
	vi.useRealTimers();
	localStorage.removeItem("planu.events.view");
	localStorage.removeItem("planu.events.sort");
});

async function mountView(events: StoredEvent[]): Promise<{
	view: ViewProbe;
	groups: PlanuEventGroups;
}> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.eventsSnapshot = { status: "ready", events };
	view.user = { uid: "MARKER_OWNER_HU1201" };
	document.body.append(view);
	mounted.push(view);
	await view.updateComplete;
	const groups =
		view.shadowRoot?.querySelector<PlanuEventGroups>("planu-event-groups");
	if (!groups) throw new Error("planu-event-groups was not rendered");
	await groups.updateComplete;
	return { view, groups };
}

async function applyFilters(
	view: ViewProbe,
	change: {
		searchTerm?: string;
		from?: Date;
		to?: Date;
		ownership?: "all" | "mine" | "shared";
		tags?: string[];
	},
): Promise<PlanuEventGroups | null> {
	view.shadowRoot?.querySelector("planu-event-filters")?.dispatchEvent(
		new CustomEvent("planu-filters-change", {
			detail: { searchTerm: "", ownership: "all", tags: [], ...change },
		}),
	);
	await view.updateComplete;
	const groups =
		view.shadowRoot?.querySelector<PlanuEventGroups>("planu-event-groups");
	if (groups) await groups.updateComplete;
	return groups ?? null;
}

const visibleHeadings = (groups: PlanuEventGroups): string[] =>
	[
		...(groups.shadowRoot?.querySelectorAll('h2:not([aria-hidden="true"])') ??
			[]),
	]
		.filter((h) => (h as HTMLElement).checkVisibility())
		.map((h) => h.textContent?.trim() ?? "");

const sectionByHeading = (
	groups: PlanuEventGroups,
	matcher: RegExp,
): HTMLElement | null =>
	[...(groups.shadowRoot?.querySelectorAll<HTMLElement>("section") ?? [])].find(
		(section) =>
			matcher.test(section.querySelector("h2")?.textContent?.trim() ?? ""),
	) ?? null;

const sectionCards = (section: HTMLElement | null): PlanuEventCard[] => [
	...(section?.querySelectorAll<PlanuEventCard>("planu-event-card") ?? []),
];

test("renders sections in actionable order: next, months, go whenever you like, folded ideas, past", async () => {
	const { groups } = await mountView([
		stored("next", "Tonight concert", {
			startDate: at(2026, 12, 20, 21),
			endDate: at(2026, 12, 20, 23),
			allDay: false,
		}),
		stored("dec", "December dinner", {
			startDate: at(2026, 12, 28),
			endDate: at(2026, 12, 28),
		}),
		stored("jan", "January hike", {
			startDate: at(2027, 1, 9),
			endDate: at(2027, 1, 9),
		}),
		stored("open-far", "Winter exhibit", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2027, 1, 14),
		}),
		stored("open-near", "Christmas market", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2026, 12, 22),
		}),
		stored("idea", "Ramen spot"),
		stored("past", "April fair", {
			startDate: at(2026, 4, 10),
			endDate: at(2026, 4, 12),
		}),
	]);

	const headings = visibleHeadings(groups);
	expect(headings).toHaveLength(6);
	expect(headings[0]).toBe("Next up");
	expect(headings[1]).toMatch(/December/i);
	expect(headings[2]).toMatch(/January/i);
	expect(headings[3]).toBe("Go whenever you like");
	expect(headings[4]).toMatch(/ideas/i);
	expect(headings[5]).toBe("Past");

	const nextSection = sectionByHeading(groups, /^Next up$/);
	const nextHeading = nextSection?.querySelector("h2");
	expect(nextHeading?.classList.contains("wa-visually-hidden")).toBe(true);
	expect(nextHeading?.getAttribute("aria-describedby")).toBeNull();
	expect(nextSection?.querySelector(".group-help")).toBeNull();

	const nextCards = sectionCards(nextSection);
	expect(
		nextCards.map((c) => [c.event.title, c.hasAttribute("compact")]),
	).toEqual([["Tonight concert", false]]);

	const decCards = sectionCards(sectionByHeading(groups, /December/i));
	expect(
		decCards.map((c) => [c.event.title, c.hasAttribute("compact")]),
	).toEqual([["December dinner", true]]);

	const anytimeCards = sectionCards(
		sectionByHeading(groups, /^Go whenever you like$/),
	);
	expect(anytimeCards.map((c) => [c.event.title, c.note])).toEqual([
		["Christmas market", "2 days left"],
		["Winter exhibit", "25 days left"],
	]);
});

test("go whenever you like orders earliest end first and shows days left notes", async () => {
	const { groups } = await mountView([
		stored("far", "Museum show", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2027, 1, 14),
		}),
		stored("today", "Closing today", {
			kind: "window",
			startDate: at(2026, 11, 1),
			endDate: at(2026, 12, 20),
		}),
		stored("tomorrow", "Closing tomorrow", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2026, 12, 21),
		}),
	]);

	const anytime = sectionByHeading(groups, /^Go whenever you like$/);
	expect(anytime).not.toBeNull();
	expect(
		sectionCards(anytime).map((card) => [card.event.title, card.note]),
	).toEqual([
		["Closing today", "Last day"],
		["Closing tomorrow", "1 day left"],
		["Museum show", "25 days left"],
	]);
});

test("undated ideas are folded by default with heading outside wa-details, and open when alone or narrowed", async () => {
	const { view, groups } = await mountView([
		stored("dec", "December dinner", {
			startDate: at(2026, 12, 28),
			endDate: at(2026, 12, 28),
		}),
		stored("idea-1", "Ramen spot"),
		stored("idea-2", "Bookshop"),
	]);

	const ideas = sectionByHeading(groups, /ideas/i);
	const ideasDetails = ideas?.querySelector<DetailsEl>("wa-details") ?? null;
	const ideasHeading = ideas?.querySelector("h2") ?? null;

	expect(ideasDetails).not.toBeNull();
	expect(ideasDetails?.open).toBe(false);
	expect(ideasHeading?.closest("wa-details")).toBeNull();
	expect(ideasDetails?.querySelector("h2")).toBeNull();

	// Searching narrows the list and reveals the folded ideas section.
	const narrowedGroups = await applyFilters(view, { searchTerm: "Ramen" });
	expect(narrowedGroups).not.toBeNull();
	const narrowedIdeas = narrowedGroups
		? sectionByHeading(narrowedGroups, /ideas/i)
		: null;
	const narrowedDetails =
		narrowedIdeas?.querySelector<DetailsEl>("wa-details") ?? null;
	expect(narrowedDetails?.open).toBe(true);
	expect(sectionCards(narrowedIdeas).map((c) => c.event.title)).toEqual([
		"Ramen spot",
	]);

	// When only undated ideas exist, the fold opens automatically.
	const alone = await mountView([stored("solo", "Solo idea")]);
	const soloIdeas = sectionByHeading(alone.groups, /ideas/i);
	expect(soloIdeas?.querySelector<DetailsEl>("wa-details")?.open).toBe(true);
});

test("search, tag filter and ownership filter keep working without a sort selector", async () => {
	const { view } = await mountView([
		stored("mine-dec", "Jazz night", {
			startDate: at(2026, 12, 24),
			endDate: at(2026, 12, 24),
			tags: ["music"],
		}),
		stored("shared-open", "Photo exhibit", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2027, 1, 10),
			userId: "MARKER_OTHER_HU1201",
			memberIds: ["MARKER_OWNER_HU1201", "MARKER_OTHER_HU1201"],
			tags: ["art"],
		}),
		stored("past-music", "Old gig", {
			startDate: at(2026, 5, 1),
			endDate: at(2026, 5, 1),
			tags: ["music"],
		}),
	]);

	// Sort selector was removed in HU-1202.
	expect(view.shadowRoot?.querySelector('wa-select[name="sort"]')).toBeNull();

	// Tag filter narrows to music plans and opens past fold.
	const byTag = await applyFilters(view, { tags: ["music"] });
	expect(byTag).not.toBeNull();
	expect(byTag ? visibleHeadings(byTag) : []).toEqual(["Next up", "Past"]);
	const pastDetails = byTag
		? sectionByHeading(byTag, /^Past$/)?.querySelector<DetailsEl>("wa-details")
		: null;
	expect(pastDetails?.open).toBe(true);

	// Ownership filter narrows to shared plans only.
	const byShared = await applyFilters(view, { ownership: "shared" });
	expect(byShared).not.toBeNull();
	expect(byShared ? visibleHeadings(byShared) : []).toEqual([
		"Go whenever you like",
	]);
});
