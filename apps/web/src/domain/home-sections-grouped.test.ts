import { expect, test } from "vitest";
import type { PlanuEvent } from "./event.js";

/** Local time, so the cases read the same in any `TZ`. */
const at = (year: number, month: number, day: number, hour = 12) =>
	new Date(year, month - 1, day, hour);

const NOW = at(2026, 12, 20, 15);

interface MonthGroup<T> {
	readonly month: Date;
	readonly events: readonly T[];
}

interface AnytimePlan<T> {
	readonly event: T;
	readonly daysLeft: number;
}

interface GroupedHomeSections<T> {
	readonly next?: T | undefined;
	readonly byMonth?: readonly MonthGroup<T>[] | undefined;
	readonly anytime?: readonly AnytimePlan<T>[] | undefined;
	readonly undated: readonly T[];
	readonly past: readonly T[];
}

const event = (
	title: string,
	overrides: Partial<PlanuEvent> = {},
): PlanuEvent =>
	({
		title,
		description: "",
		location: "",
		startDate: null,
		endDate: null,
		imageUrl: "",
		userId: "MARKER_USER_HU1201",
		memberIds: ["MARKER_USER_HU1201"],
		roles: {},
		allDay: true,
		isPublic: false,
		tags: [],
		createdAt: null,
		...overrides,
	}) as PlanuEvent;

const titles = (events: readonly PlanuEvent[]) =>
	events.map((item) => item.title);

const monthKey = (date: Date) =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

test("groups plans into next, dated by month, open periods without a chosen day, undated ideas and past", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const sections = mod.homeSections(
		[
			event("Enero tarde", {
				startDate: at(2027, 1, 20),
				endDate: at(2027, 1, 20),
			}),
			event("Concierto hoy", {
				startDate: at(2026, 12, 20, 21),
				endDate: at(2026, 12, 20, 23),
				allDay: false,
			}),
			event("Cena dic", {
				startDate: at(2026, 12, 27),
				endDate: at(2026, 12, 27),
			}),
			event("Enero pronto", {
				startDate: at(2027, 1, 5),
				endDate: at(2027, 1, 5),
			}),
			event("Expo larga", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2027, 1, 14),
			}),
			event("Mercado navideño", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2026, 12, 23),
			}),
			event("Ramen sin fecha"),
			event("Feria pasada", {
				startDate: at(2026, 4, 20),
				endDate: at(2026, 4, 25),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(sections.next?.title).toBe("Concierto hoy");
	expect(
		sections.byMonth?.map((group) => [
			monthKey(group.month),
			titles(group.events),
		]),
	).toEqual([
		["2026-12", ["Cena dic"]],
		["2027-01", ["Enero pronto", "Enero tarde"]],
	]);
	expect(
		sections.anytime?.map((item) => [item.event.title, item.daysLeft]),
	).toEqual([
		["Mercado navideño", 3],
		["Expo larga", 25],
	]);
	expect(titles(sections.undated)).toEqual(["Ramen sin fecha"]);
	expect(titles(sections.past)).toEqual(["Feria pasada"]);
});

test("next up is always a dated plan and never an open period with no chosen day", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const withDated = mod.homeSections(
		[
			event("Expo mañana", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2026, 12, 21),
			}),
			event("Cena", { startDate: at(2026, 12, 27), endDate: at(2026, 12, 27) }),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(withDated.next?.title).toBe("Cena");
	expect(withDated.byMonth).toEqual([]);
	expect(
		withDated.anytime?.map((item) => [item.event.title, item.daysLeft]),
	).toEqual([["Expo mañana", 1]]);

	const onlyOpen = mod.homeSections(
		[
			event("Expo larga", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2027, 1, 20),
			}),
			event("Expo corta", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2026, 12, 24),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(onlyOpen.next).toBeUndefined();
	expect(onlyOpen.byMonth).toEqual([]);
	expect(
		onlyOpen.anytime?.map((item) => [item.event.title, item.daysLeft]),
	).toEqual([
		["Expo corta", 4],
		["Expo larga", 31],
	]);
});

test("a window period with a chosen day goes into next or its planned month, not anytime", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const sections = mod.homeSections(
		[
			event("Circo elegido", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2027, 1, 15),
				plannedAt: at(2026, 12, 21, 18),
			}),
			event("Museo elegido", {
				kind: "window",
				startDate: at(2026, 12, 1),
				endDate: at(2027, 2, 15),
				plannedAt: at(2027, 1, 10, 11),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(sections.next?.title).toBe("Circo elegido");
	expect(
		sections.byMonth?.map((group) => [
			monthKey(group.month),
			titles(group.events),
		]),
	).toEqual([["2027-01", ["Museo elegido"]]]);
	expect(sections.anytime).toEqual([]);
});

test("multiDay and single-day plans stay in dated months, not in anytime", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const sections = mod.homeSections(
		[
			event("Cena", {
				startDate: at(2026, 12, 21, 20),
				endDate: at(2026, 12, 21, 23),
				allDay: false,
			}),
			event("Festival", {
				kind: "multiDay",
				startDate: at(2026, 12, 26),
				endDate: at(2026, 12, 28),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(sections.next?.title).toBe("Cena");
	expect(
		sections.byMonth?.map((group) => [
			monthKey(group.month),
			titles(group.events),
		]),
	).toEqual([["2026-12", ["Festival"]]]);
	expect(sections.anytime).toEqual([]);
});

test("anytime includes open periods ending today (0 days) and far out, and treats missing kind as window", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const sections = mod.homeSections(
		[
			event("Sin tipo lejos", {
				startDate: at(2026, 12, 1),
				endDate: at(2027, 2, 3),
			}),
			event("Acaba hoy", {
				startDate: at(2026, 11, 1),
				endDate: at(2026, 12, 20),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(
		sections.anytime?.map((item) => [item.event.title, item.daysLeft]),
	).toEqual([
		["Acaba hoy", 0],
		["Sin tipo lejos", 45],
	]);
});

test("empty months are omitted and past open periods go to past", async () => {
	const mod = await import("./home-sections.js");
	expect(mod).toHaveProperty("homeSections");

	const sections = mod.homeSections(
		[
			event("Hoy", { startDate: at(2026, 12, 21), endDate: at(2026, 12, 21) }),
			event("Diciembre", {
				startDate: at(2026, 12, 29),
				endDate: at(2026, 12, 29),
			}),
			event("Marzo", { startDate: at(2027, 3, 4), endDate: at(2027, 3, 4) }),
			event("Expo pasada", {
				kind: "window",
				startDate: at(2026, 10, 1),
				endDate: at(2026, 11, 30),
			}),
		],
		{ now: NOW },
	) as unknown as GroupedHomeSections<PlanuEvent>;

	expect(sections.next?.title).toBe("Hoy");
	expect(
		sections.byMonth?.map((group) => [
			monthKey(group.month),
			titles(group.events),
		]),
	).toEqual([
		["2026-12", ["Diciembre"]],
		["2027-03", ["Marzo"]],
	]);
	expect(sections.anytime).toEqual([]);
	expect(titles(sections.past)).toEqual(["Expo pasada"]);
});
