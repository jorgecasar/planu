import "@awesome.me/webawesome/dist/styles/webawesome.css";
import { ContextProvider } from "@lit/context";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import {
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import type { FiltersChange } from "../events/event-filters.js";
import "../events/events-view.js";
import type { NavigateRequest } from "../navigation.js";
import "./month-menu.js";

type Menu = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

type ViewProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
};

function local(text: string): Date {
	return new Date(text.includes("T") ? text : `${text}T12:00`);
}

function datedPlan(
	id: string,
	title: string,
	start: string,
	options: {
		end?: string;
		location?: string;
		allDay?: boolean;
		userId?: string;
		tags?: string[];
	} = {},
): StoredEvent {
	return {
		id,
		title,
		description: "",
		startDate: local(start),
		endDate: options.end ? local(options.end) : null,
		location: options.location ?? "",
		imageUrl: "",
		userId: options.userId ?? "u1",
		memberIds: [options.userId ?? "u1"],
		roles: {},
		allDay: options.allDay ?? false,
		isPublic: false,
		tags: options.tags ?? [],
		createdAt: null,
	} as StoredEvent;
}

function undatedIdea(
	id: string,
	title: string,
	options: {
		location?: string;
		allDay?: boolean;
		userId?: string;
		tags?: string[];
	} = {},
): StoredEvent {
	return {
		id,
		title,
		description: "",
		startDate: null,
		endDate: null,
		location: options.location ?? "",
		imageUrl: "",
		userId: options.userId ?? "u1",
		memberIds: [options.userId ?? "u1"],
		roles: {},
		allDay: options.allDay ?? false,
		isPublic: false,
		tags: options.tags ?? [],
		createdAt: null,
	} as StoredEvent;
}

function mountMenu(setup: (el: Menu) => void = () => {}): Menu {
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	setup(el);
	document.body.append(el);
	return el;
}

function toggle(el: Menu): HTMLButtonElement | null {
	return el.shadowRoot?.querySelector<HTMLButtonElement>(".toggle") ?? null;
}

function calendar(el: Menu): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>("planu-month-calendar") ?? null
	);
}

function dayPlansRoot(el: Menu): HTMLElement | null {
	return el.shadowRoot?.querySelector<HTMLElement>(".day-plans") ?? null;
}

function createButton(el: Menu): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(".day-plans wa-button") ?? null
	);
}

function findIdeasHeading(el: Menu): HTMLElement | null {
	const headings = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			".day-plans h2, .day-plans h3, .day-plans h4",
		) ?? []),
	];
	return (
		headings.find(
			(heading) =>
				!heading.classList.contains("day-heading") &&
				/ideas/i.test(heading.textContent ?? ""),
		) ?? null
	);
}

function findLinkByTitle(el: Menu, title: string): HTMLAnchorElement | null {
	const links = [
		...(el.shadowRoot?.querySelectorAll<HTMLAnchorElement>(".day-plans a") ??
			[]),
	];
	return links.find((link) => link.textContent?.trim() === title) ?? null;
}

function followsInDom(before: Node | null, after: Node | null): boolean {
	if (!before || !after) return false;
	return Boolean(
		before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

function findScrollableAncestor(
	start: HTMLElement | null,
	stopAt: Element | null,
): HTMLElement | null {
	let current = start?.parentElement ?? null;
	while (current && current !== stopAt?.parentElement) {
		const overflowY = getComputedStyle(current).overflowY;
		if (
			(overflowY === "auto" || overflowY === "scroll") &&
			current.scrollHeight > current.clientHeight
		) {
			return current;
		}
		current = current.parentElement;
	}
	return null;
}

const VIEWPORT = { width: window.innerWidth, height: window.innerHeight };
let originalBodyOverflow = "";
let originalHtmlOverflow = "";

beforeEach(() => {
	originalBodyOverflow = document.body.style.overflow;
	originalHtmlOverflow = document.documentElement.style.overflow;
});

afterEach(async () => {
	document.body.innerHTML = "";
	document.body.style.overflow = originalBodyOverflow;
	document.documentElement.style.overflow = originalHtmlOverflow;
	vi.useRealTimers();
	vi.restoreAllMocks();
	await page.viewport(VIEWPORT.width, VIEWPORT.height);
});

test("when choosing today or a future day, an undated ideas block appears below the day's plans", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [
			datedPlan("p-today", "Plan de hoy", "2026-12-15T10:00"),
			datedPlan("p-future", "Plan futuro", "2026-12-20T18:00"),
			undatedIdea("i1", "Idea ramen"),
			undatedIdea("i2", "Idea museo"),
		];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// Today is selected by default
	const todayPlanLink = findLinkByTitle(el, "Plan de hoy");
	const ideasHeadingToday = findIdeasHeading(el);
	const idea1Today = findLinkByTitle(el, "Idea ramen");
	const idea2Today = findLinkByTitle(el, "Idea museo");

	expect(todayPlanLink).not.toBeNull();
	expect(ideasHeadingToday).not.toBeNull();
	expect(idea1Today).not.toBeNull();
	expect(idea2Today).not.toBeNull();
	expect(followsInDom(todayPlanLink, ideasHeadingToday)).toBe(true);
	expect(followsInDom(ideasHeadingToday, idea1Today)).toBe(true);
	expect(followsInDom(ideasHeadingToday, idea2Today)).toBe(true);

	// Choose a future day
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-20") }),
	);
	await el.updateComplete;

	const futurePlanLink = findLinkByTitle(el, "Plan futuro");
	const ideasHeadingFuture = findIdeasHeading(el);
	const idea1Future = findLinkByTitle(el, "Idea ramen");
	const idea2Future = findLinkByTitle(el, "Idea museo");

	expect(futurePlanLink).not.toBeNull();
	expect(ideasHeadingFuture).not.toBeNull();
	expect(idea1Future).not.toBeNull();
	expect(idea2Future).not.toBeNull();
	expect(followsInDom(futurePlanLink, ideasHeadingFuture)).toBe(true);
	expect(followsInDom(ideasHeadingFuture, idea1Future)).toBe(true);
});

test("the ideas block has its own heading, each idea renders without a time, and the day counter excludes ideas", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [
			datedPlan("p1", "Desayuno", "2026-12-15T09:30", {
				location: "Cafetería",
				allDay: false,
			}),
			undatedIdea("i1", "Idea cine", { location: "Centro", allDay: false }),
			undatedIdea("i2", "Idea parque", { allDay: false }),
		];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const dayHeadingText = (
		el.shadowRoot?.querySelector(".day-heading")?.textContent ?? ""
	).replace(/\s+/g, " ");
	expect(dayHeadingText).toMatch(/\b1 plan\b/);
	expect(dayHeadingText).not.toMatch(/\b3 plans\b/);

	const ideasHeading = findIdeasHeading(el);
	expect(ideasHeading).not.toBeNull();

	const datedItemText =
		findLinkByTitle(el, "Desayuno")?.closest("li")?.textContent ?? "";
	expect(datedItemText).toMatch(/9:30/);

	const idea1ItemText =
		findLinkByTitle(el, "Idea cine")?.closest("li")?.textContent ?? "";
	const idea2ItemText =
		findLinkByTitle(el, "Idea parque")?.closest("li")?.textContent ?? "";
	expect(idea1ItemText).toContain("Idea cine");
	expect(idea1ItemText).not.toMatch(/\d{1,2}:\d{2}/);
	expect(idea1ItemText).not.toMatch(/\b(AM|PM)\b/i);
	expect(idea2ItemText).toContain("Idea parque");
	expect(idea2ItemText).not.toMatch(/\d{1,2}:\d{2}/);
	expect(idea2ItemText).not.toMatch(/\b(AM|PM)\b/i);
});

test("a day with no plans still states there are no plans on that day and shows the undated ideas below", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [
			undatedIdea("i1", "Idea sin fecha 1"),
			undatedIdea("i2", "Idea sin fecha 2"),
		];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const dayHeadingText = (
		el.shadowRoot?.querySelector(".day-heading")?.textContent ?? ""
	).replace(/\s+/g, " ");
	expect(dayHeadingText).toMatch(/\b0 plans\b/);

	const emptyMsg = el.shadowRoot?.querySelector<HTMLElement>("p.plans") ?? null;
	expect(emptyMsg).not.toBeNull();
	expect((emptyMsg?.textContent ?? "").toLowerCase()).toContain(
		"no plans on this day.",
	);

	const ideasHeading = findIdeasHeading(el);
	const idea1 = findLinkByTitle(el, "Idea sin fecha 1");
	const idea2 = findLinkByTitle(el, "Idea sin fecha 2");

	expect(ideasHeading).not.toBeNull();
	expect(idea1).not.toBeNull();
	expect(idea2).not.toBeNull();
	expect(followsInDom(emptyMsg, ideasHeading)).toBe(true);
	expect(followsInDom(ideasHeading, idea1)).toBe(true);
});

test("a past day does not show undated ideas, and when there are no ideas the block is omitted", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [
			datedPlan("p-past", "Plan pasado", "2026-12-10T10:00"),
			datedPlan("p-today", "Plan de hoy", "2026-12-15T10:00"),
			undatedIdea("i1", "Idea pendiente"),
		];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// Today shows the undated idea first (so hiding it on a past day is a real change)
	expect(findLinkByTitle(el, "Idea pendiente")).not.toBeNull();

	// Select a past day
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-10") }),
	);
	await el.updateComplete;

	expect(findLinkByTitle(el, "Plan pasado")).not.toBeNull();
	expect(findIdeasHeading(el)).toBeNull();
	expect(findLinkByTitle(el, "Idea pendiente")).toBeNull();
	expect(dayPlansRoot(el)?.textContent ?? "").not.toContain("Idea pendiente");

	// Today with no undated ideas at all
	const elNoIdeas = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [datedPlan("p-today", "Plan de hoy", "2026-12-15T10:00")];
	});
	await elNoIdeas.updateComplete;
	toggle(elNoIdeas)?.click();
	await elNoIdeas.updateComplete;

	expect(findLinkByTitle(elNoIdeas, "Plan de hoy")).not.toBeNull();
	expect(findIdeasHeading(elNoIdeas)).toBeNull();
});

test("clicking an undated idea opens its plan without assigning a date", async () => {
	await page.viewport(390, 744);
	const idea = undatedIdea("MARKER_IDEA_HU1398", "Idea concierto");
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [idea];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const navigated: string[] = [];
	el.addEventListener("planu-navigate", (event) => {
		navigated.push((event as CustomEvent<NavigateRequest>).detail.path);
	});

	const link = findLinkByTitle(el, "Idea concierto");
	expect(link).not.toBeNull();
	expect(link?.getAttribute("href")).toBe("/app/events/MARKER_IDEA_HU1398");

	link?.click();
	await el.updateComplete;

	expect(navigated).toEqual(["/app/events/MARKER_IDEA_HU1398"]);
	expect(navigated[0]).not.toContain("date=");
	expect(idea.startDate).toBeNull();
	expect(idea.endDate).toBeNull();
	expect(idea.plannedAt).toBeUndefined();
});

test("undated ideas in the month panel respect active search, tag and ownership filters", async () => {
	await page.viewport(1280, 800);
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(local("2026-12-15T12:00"));

	const events: StoredEvent[] = [
		datedPlan("p1", "Concierto rock", "2026-12-15T20:00", {
			userId: "u1",
			tags: ["musica"],
		}),
		undatedIdea("i-jazz", "Concierto jazz", {
			userId: "u1",
			tags: ["musica"],
		}),
		undatedIdea("i-hike", "Ruta montaña", {
			userId: "u2",
			tags: ["aire"],
		}),
	];

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: "u1",
			email: "u1@example.com",
			displayName: "U1",
			photoURL: null,
			emailVerified: true,
			provider: "password",
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events },
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => undefined,
	});
	document.body.append(host);

	const view = document.createElement("planu-events-view") as ViewProbe;
	host.append(view);
	await view.updateComplete;

	const menu = view.shadowRoot?.querySelector<Menu>("planu-month-menu") ?? null;
	expect(menu).not.toBeNull();
	if (!menu) return;
	await menu.updateComplete;

	const filters = view.shadowRoot?.querySelector("planu-event-filters");
	expect(filters).not.toBeNull();

	// Unfiltered: both undated ideas appear
	expect(findLinkByTitle(menu, "Concierto jazz")).not.toBeNull();
	expect(findLinkByTitle(menu, "Ruta montaña")).not.toBeNull();

	const applyFilter = async (detail: FiltersChange) => {
		filters?.dispatchEvent(
			new CustomEvent<FiltersChange>("planu-filters-change", {
				detail,
				bubbles: true,
				composed: true,
			}),
		);
		await view.updateComplete;
		await menu.updateComplete;
	};

	// Search filter
	await applyFilter({
		searchTerm: "jazz",
		from: null,
		to: null,
		ownership: "all",
		tags: [],
	});
	expect(findLinkByTitle(menu, "Concierto jazz")).not.toBeNull();
	expect(findLinkByTitle(menu, "Ruta montaña")).toBeNull();

	// Ownership filter ("shared" = owned by u2)
	await applyFilter({
		searchTerm: "",
		from: null,
		to: null,
		ownership: "shared",
		tags: [],
	});
	expect(findLinkByTitle(menu, "Ruta montaña")).not.toBeNull();
	expect(findLinkByTitle(menu, "Concierto jazz")).toBeNull();

	// Tag filter
	await applyFilter({
		searchTerm: "",
		from: null,
		to: null,
		ownership: "all",
		tags: ["musica"],
	});
	expect(findLinkByTitle(menu, "Concierto jazz")).not.toBeNull();
	expect(findLinkByTitle(menu, "Ruta montaña")).toBeNull();

	// Search matching no undated ideas removes the ideas block
	await applyFilter({
		searchTerm: "rock",
		from: null,
		to: null,
		ownership: "all",
		tags: [],
	});
	expect(findLinkByTitle(menu, "Concierto rock")).not.toBeNull();
	expect(findIdeasHeading(menu)).toBeNull();
});

test("works in both the mobile panel and the fixed desktop month: the list scrolls and the plan button stays visible", async () => {
	const manyEvents: StoredEvent[] = [
		...Array.from({ length: 5 }, (_, i) =>
			datedPlan(`p${i}`, `Plan ${i}`, "2026-12-15T10:00", {
				location: `Lugar ${i}`,
			}),
		),
		...Array.from({ length: 15 }, (_, i) => undatedIdea(`i${i}`, `Idea ${i}`)),
	];

	// Mobile panel
	await page.viewport(390, 744);
	const mobile = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = manyEvents;
	});
	await mobile.updateComplete;
	toggle(mobile)?.click();
	await mobile.updateComplete;

	const mobileLastIdea = findLinkByTitle(mobile, "Idea 14");
	expect(mobileLastIdea).not.toBeNull();
	const mobilePanel = mobile.shadowRoot?.querySelector("#panel") ?? null;
	const mobileScroller = findScrollableAncestor(mobileLastIdea, mobilePanel);
	expect(mobileScroller).not.toBeNull();

	mobileLastIdea?.scrollIntoView({ block: "nearest" });
	const mobileBtnRect = createButton(mobile)?.getBoundingClientRect();
	expect(mobileBtnRect?.height).toBeGreaterThan(0);
	expect(mobileBtnRect?.top).toBeGreaterThanOrEqual(0);
	expect(mobileBtnRect?.bottom).toBeLessThanOrEqual(window.innerHeight);

	mobile.remove();

	// Fixed desktop month
	await page.viewport(1280, 800);
	const desktop = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = manyEvents;
	});
	await desktop.updateComplete;

	const desktopLastIdea = findLinkByTitle(desktop, "Idea 14");
	expect(desktopLastIdea).not.toBeNull();
	const desktopPanel = desktop.shadowRoot?.querySelector("#panel") ?? null;
	const desktopScroller = findScrollableAncestor(desktopLastIdea, desktopPanel);
	expect(desktopScroller).not.toBeNull();

	desktopLastIdea?.scrollIntoView({ block: "nearest" });
	const desktopBtnRect = createButton(desktop)?.getBoundingClientRect();
	expect(desktopBtnRect?.height).toBeGreaterThan(0);
	expect(desktopBtnRect?.top).toBeGreaterThanOrEqual(0);
	expect(desktopBtnRect?.bottom).toBeLessThanOrEqual(window.innerHeight);
});

test("the screen reader live region announces both the day's plan count and the undated ideas count", async () => {
	await page.viewport(390, 744);
	const el = mountMenu((view) => {
		view.today = local("2026-12-15");
		view.events = [
			datedPlan("p1", "Uno", "2026-12-15T10:00"),
			datedPlan("p2", "Dos", "2026-12-15T12:00"),
			datedPlan("p-past", "Pasado", "2026-12-10T10:00"),
			undatedIdea("i1", "Idea 1"),
			undatedIdea("i2", "Idea 2"),
			undatedIdea("i3", "Idea 3"),
		];
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const live = el.shadowRoot?.querySelector('[aria-live], [role="status"]');
	const readLive = () => (live?.textContent ?? "").replace(/\s+/g, " ").trim();

	// Today with 2 plans and 3 ideas
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-15") }),
	);
	await el.updateComplete;
	const todayAnnouncement = readLive();
	expect(todayAnnouncement).toContain("15");
	expect(todayAnnouncement).toMatch(/\b2\s+plans\b/i);
	expect(todayAnnouncement).toMatch(/\b3\s+ideas\b/i);

	// Future day with 0 plans and 1 idea (singular)
	el.events = [
		datedPlan("p-past", "Pasado", "2026-12-10T10:00"),
		undatedIdea("i1", "Idea 1"),
	];
	await el.updateComplete;
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-20") }),
	);
	await el.updateComplete;
	const futureAnnouncement = readLive();
	expect(futureAnnouncement).toContain("20");
	expect(futureAnnouncement).toMatch(/\b0\s+plans\b/i);
	expect(futureAnnouncement).toMatch(/\b1\s+idea\b/i);

	// Past day with 1 plan: does not announce ideas
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-10") }),
	);
	await el.updateComplete;
	const pastAnnouncement = readLive();
	expect(pastAnnouncement).toContain("10");
	expect(pastAnnouncement).toMatch(/\b1\s+plan\b/i);
	expect(pastAnnouncement).not.toMatch(/\bidea/i);

	// Today with no undated ideas: does not announce ideas
	el.events = [datedPlan("p1", "Uno", "2026-12-15T10:00")];
	await el.updateComplete;
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-15") }),
	);
	await el.updateComplete;
	const noIdeasAnnouncement = readLive();
	expect(noIdeasAnnouncement).toContain("15");
	expect(noIdeasAnnouncement).toMatch(/\b1\s+plan\b/i);
	expect(noIdeasAnnouncement).not.toMatch(/\bidea/i);
});
