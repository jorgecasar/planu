import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	test,
	vi,
} from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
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
	userId: "MARKER_OWNER_ES_HU1201",
	memberIds: ["MARKER_OWNER_ES_HU1201"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const mounted: HTMLElement[] = [];

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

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

afterAll(() => {
	vi.restoreAllMocks();
});

async function mountGroups(events: StoredEvent[]): Promise<PlanuEventGroups> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.eventsSnapshot = { status: "ready", events };
	view.user = { uid: "MARKER_OWNER_ES_HU1201" };
	document.body.append(view);
	mounted.push(view);
	await view.updateComplete;
	const groups =
		view.shadowRoot?.querySelector<PlanuEventGroups>("planu-event-groups");
	if (!groups) throw new Error("planu-event-groups was not rendered");
	await groups.updateComplete;
	return groups;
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

test("muestra los encabezados en español en el orden de HU-1201", async () => {
	const groups = await mountGroups([
		stored("next", "Concierto hoy", {
			startDate: at(2026, 12, 20, 21),
			endDate: at(2026, 12, 20, 23),
			allDay: false,
		}),
		stored("dec", "Cena navideña", {
			startDate: at(2026, 12, 28),
			endDate: at(2026, 12, 28),
		}),
		stored("jan", "Ruta de invierno", {
			startDate: at(2027, 1, 9),
			endDate: at(2027, 1, 9),
		}),
		stored("open-far", "Expo larga", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2027, 1, 14),
		}),
		stored("open-today", "Mercado hoy", {
			kind: "window",
			startDate: at(2026, 11, 1),
			endDate: at(2026, 12, 20),
		}),
		stored("open-one", "Teatro mañana", {
			kind: "window",
			startDate: at(2026, 12, 1),
			endDate: at(2026, 12, 21),
		}),
		stored("idea-1", "Ramen"),
		stored("idea-2", "Librería"),
		stored("past", "Feria pasada", {
			startDate: at(2026, 4, 10),
			endDate: at(2026, 4, 12),
		}),
	]);

	const headings = visibleHeadings(groups);
	expect(headings).toHaveLength(6);
	expect(headings[0]).toBe("Lo próximo");
	expect(headings[1]).toMatch(/diciembre/i);
	expect(headings[2]).toMatch(/enero/i);
	expect(headings[3]).toBe("Puedes ir cuando quieras");
	expect(headings[4]).toMatch(/^Ideas sin fecha(\s*\(\d+\))?$/);
	expect(headings[5]).toBe("Pasados");

	const nextSection = sectionByHeading(groups, /^Lo próximo$/);
	const nextHeading = nextSection?.querySelector("h2");
	expect(nextHeading?.classList.contains("wa-visually-hidden")).toBe(true);
	expect(nextHeading?.getAttribute("aria-describedby")).toBeNull();
	expect(nextSection?.querySelector(".group-help")).toBeNull();

	const anytime = sectionByHeading(groups, /^Puedes ir cuando quieras$/);
	const anytimeCards = [
		...(anytime?.querySelectorAll<PlanuEventCard>("planu-event-card") ?? []),
	];
	expect(anytimeCards.map((card) => [card.event.title, card.note])).toEqual([
		["Mercado hoy", "Último día"],
		["Teatro mañana", "Queda 1 día"],
		["Expo larga", "Quedan 25 días"],
	]);

	const ideas = sectionByHeading(groups, /^Ideas sin fecha/);
	const ideasSummary =
		ideas?.querySelector("wa-details")?.getAttribute("summary") ?? "";
	expect(ideasSummary).toContain("2");
	expect(ideasSummary).not.toMatch(/evento/i);
});
