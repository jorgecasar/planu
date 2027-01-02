import { render } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { type HomeSections, homeSections } from "../../domain/home-sections.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";
import { renderPagePeriod } from "./plan-line.js";

const OriginalDateTimeFormat = Intl.DateTimeFormat;

function stubViewerTimeZone(viewerZone: string) {
	function DateTimeFormat(
		locales?: Intl.LocalesArgument,
		options?: Intl.DateTimeFormatOptions,
	) {
		return new OriginalDateTimeFormat(locales, {
			...options,
			timeZone: options?.timeZone ?? viewerZone,
		});
	}
	DateTimeFormat.prototype = OriginalDateTimeFormat.prototype;
	DateTimeFormat.supportedLocalesOf = OriginalDateTimeFormat.supportedLocalesOf;
	vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
		DateTimeFormat as unknown as typeof Intl.DateTimeFormat,
	);
}

const makeEvent = (overrides: Partial<StoredEvent>): StoredEvent => ({
	id: "e1",
	title: "Concert",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

const textOf = (root: ShadowRoot | null | undefined, selector: string) =>
	root?.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "";

test("the day column names the same day as the card of a plan from another zone", async () => {
	stubViewerTimeZone("America/Los_Angeles");
	// 4 July in Madrid, still 3 July for the viewer.
	const event = makeEvent({
		allDay: true,
		timeZone: "Europe/Madrid",
		startDate: new Date("2027-07-03T22:00:00Z"),
	});
	const el = document.createElement("planu-event-groups") as PlanuEventGroups;
	const sections: HomeSections<StoredEvent> = {
		...homeSections<StoredEvent>([], {
			now: new Date("2027-01-01T12:00:00Z"),
		}),
		past: [event],
	};
	el.sections = sections;
	document.body.append(el);
	await el.updateComplete;

	expect(textOf(el.shadowRoot, ".day-date .day")).toBe("4");
});

test("a month is the one the plan's own day falls in", () => {
	stubViewerTimeZone("America/Los_Angeles");
	// 1 July in Madrid, 30 June for the viewer.
	const events = [1, 2].map((n) =>
		makeEvent({
			id: `e${n}`,
			allDay: true,
			timeZone: "Europe/Madrid",
			startDate: new Date("2027-06-30T22:00:00Z"),
		}),
	);

	const { byMonth } = homeSections(events, {
		now: new Date("2027-01-01T12:00:00Z"),
	});

	expect(byMonth.map(({ month }) => month.getMonth())).toEqual([6]);
});

test("the chosen day of a window plan is written in the plan's time", async () => {
	stubViewerTimeZone("Asia/Tokyo");
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.event = makeEvent({
		kind: "window",
		allDay: true,
		timeZone: "Europe/Madrid",
		startDate: new Date("2027-07-03T22:00:00Z"),
		endDate: new Date("2027-07-10T22:00:00Z"),
		// 19:30 in Madrid, already 5 July in Tokyo.
		plannedAt: new Date("2027-07-04T17:30:00Z"),
	});
	document.body.append(el);
	await el.updateComplete;
	const text = textOf(el.shadowRoot, ".meta");

	expect(text).toMatch(/Plan: Jul 4, 2027, 7:30/);
	expect(text).toContain("Time in another time zone");
});

test("the viewer's own time of a plan with only a start carries no sentence around it", () => {
	stubViewerTimeZone("Asia/Tokyo");
	const host = document.createElement("div");
	render(
		renderPagePeriod(
			makeEvent({
				timeZone: "Europe/Madrid",
				startDate: new Date("2027-07-04T17:30:00Z"),
			}),
		),
		host,
	);

	expect(host.textContent).toContain("Your time: Jul 5, 2027");
});
