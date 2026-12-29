import { expect, test } from "vitest";
import type { PlanuEvent } from "./event.js";
import { daysLeft, homeSections } from "./home-sections.js";

/** Local time, so the cases read the same in any `TZ`. */
const at = (month: number, date: number, hour = 12) =>
	new Date(2026, month - 1, date, hour);

const NOW = at(12, 20, 15);

const event = (title: string, overrides: Partial<PlanuEvent> = {}) =>
	({
		title,
		description: "",
		location: "",
		startDate: null,
		endDate: null,
		imageUrl: "",
		userId: "u1",
		memberIds: ["u1"],
		roles: {},
		allDay: true,
		tags: [],
		createdAt: null,
		...overrides,
	}) as PlanuEvent;

const titles = (events: readonly PlanuEvent[]) => events.map((e) => e.title);

/** The dated plans after the next one, across months. */
const dated = (sections: ReturnType<typeof homeSections>) =>
	sections.byMonth.flatMap((group) => group.events);

test("lo próximo es el plan más cercano de hoy en adelante, y no se repite", () => {
	const sections = homeSections(
		[
			event("Cena", { startDate: at(12, 27) }),
			event("Concierto", { startDate: at(12, 20, 21), allDay: false }),
			event("Ramen"),
		],
		{ now: NOW },
	);

	expect(sections.next?.title).toBe("Concierto");
	expect(titles(dated(sections))).toEqual(["Cena"]);
	expect(titles(sections.undated)).toEqual(["Ramen"]);
});

test("un periodo en curso se ordena por su fin, no por su inicio", () => {
	const sections = homeSections(
		[
			event("Lejano", { startDate: at(12, 30) }),
			event("Expo", { startDate: at(10, 1), endDate: at(12, 28) }),
			event("Cerca", { startDate: at(12, 22) }),
		],
		{ now: NOW },
	);

	expect(sections.next?.title).toBe("Cerca");
	expect(titles(dated(sections))).toEqual(["Lejano"]);
	expect(sections.anytime.map((item) => item.event.title)).toEqual(["Expo"]);
});

test("un periodo sin día elegido no se mezcla con los fechados, acabe cuando acabe", () => {
	const sections = homeSections(
		[
			event("Enero", { startDate: new Date(2027, 0, 2) }),
			event("Circo", { startDate: at(12, 1), endDate: at(12, 31) }),
			event("Mañana", { startDate: at(12, 21) }),
		],
		{ now: NOW },
	);

	expect(sections.anytime.map((item) => item.event.title)).toEqual(["Circo"]);
	expect(sections.next?.title).toBe("Mañana");
	expect(titles(dated(sections))).toEqual(["Enero"]);
});

test("puedes ir cuando quieras: periodos abiertos por días que quedan", () => {
	const sections = homeSections(
		[
			event("Diez", { startDate: at(12, 1), endDate: at(12, 30) }),
			event("Once", { startDate: at(12, 1), endDate: at(12, 31) }),
			event("Hoy", { startDate: at(11, 1), endDate: at(12, 20) }),
			event("Tres", { startDate: at(12, 22), endDate: at(12, 23) }),
		],
		{ now: NOW },
	);

	expect(
		sections.anytime.map(({ event, daysLeft }) => [event.title, daysLeft]),
	).toEqual([
		["Hoy", 0],
		["Tres", 3],
		["Diez", 10],
		["Once", 11],
	]);
	expect(titles(dated(sections))).toEqual([]);
});

test("un evento de un solo día no es un periodo que se acaba", () => {
	const sections = homeSections(
		[
			event("Cena", {
				startDate: at(12, 22, 20),
				endDate: at(12, 22, 23),
				allDay: false,
			}),
		],
		{ now: NOW },
	);

	expect(sections.anytime).toEqual([]);
	expect(sections.next?.title).toBe("Cena");
});

test("lo pasado va a su pliegue", () => {
	const sections = homeSections(
		[event("Feria", { startDate: at(4, 20), endDate: at(4, 25) })],
		{ now: NOW },
	);

	expect(titles(sections.past)).toEqual(["Feria"]);
	expect(sections.next).toBeUndefined();
	expect(sections.anytime).toEqual([]);
});

test("algo con hora que empezó antes de hoy y no tiene fin ya es pasado y no se destaca", () => {
	// Without an end it closes with its start (#776): it never takes the place
	// of tonight's plan.
	const sections = homeSections(
		[
			event("Teatro", { startDate: at(12, 12, 20), allDay: false }),
			event("Concierto", { startDate: at(12, 23, 21), allDay: false }),
		],
		{ now: NOW },
	);

	expect(sections.next?.title).toBe("Concierto");
	expect(titles(dated(sections))).toEqual([]);
	expect(titles(sections.past)).toEqual(["Teatro"]);
});

test("con otro orden elegido, los próximos lo siguen y lo próximo no cambia", () => {
	const sections = homeSections(
		[
			event("Zarzuela", { startDate: at(12, 21) }),
			event("Ballet", { startDate: at(12, 29) }),
			event("Ópera", { startDate: at(12, 24) }),
		],
		{ now: NOW, sort: { field: "title", direction: "asc" }, locale: "es" },
	);

	expect(sections.next?.title).toBe("Zarzuela");
	expect(titles(dated(sections))).toEqual(["Ballet", "Ópera"]);
});

test("los días que quedan se cuentan por días del calendario, también con cambio de hora", () => {
	expect(daysLeft(new Date(2026, 2, 31, 0), new Date(2026, 2, 27, 23))).toBe(4);
	expect(daysLeft(new Date(2026, 9, 26, 0), new Date(2026, 9, 24, 1))).toBe(2);
	expect(daysLeft(at(12, 20, 0), NOW)).toBe(0);
});

// HU-928 (ADR 0032): the home screen respects the event kind and its plan.

test("puedes ir cuando quieras solo admite periodos sin plan, con tipo window o sin tipo", () => {
	const sections = homeSections(
		[
			event("Sin tipo", { startDate: at(12, 1), endDate: at(12, 28) }),
			event("Ventana", {
				kind: "window",
				plannedAt: null,
				startDate: at(12, 1),
				endDate: at(12, 30),
			}),
			event("Once días", {
				kind: "window",
				startDate: at(12, 1),
				endDate: at(12, 31),
			}),
			event("Festival", {
				kind: "multiDay",
				startDate: at(12, 22),
				endDate: at(12, 23),
			}),
			event("Feria con plan", {
				kind: "window",
				plannedAt: at(12, 24),
				startDate: at(12, 1),
				endDate: at(12, 25),
			}),
		],
		{ now: NOW },
	);

	expect(sections.anytime.map((item) => item.event.title)).toEqual([
		"Sin tipo",
		"Ventana",
		"Once días",
	]);
});

test("un evento de varios días que acaba pronto va entre los próximos", () => {
	const sections = homeSections(
		[
			event("Cena", { startDate: at(12, 23) }),
			event("Festival", {
				kind: "multiDay",
				startDate: at(12, 22),
				endDate: at(12, 24),
			}),
		],
		{ now: NOW },
	);

	expect(sections.anytime).toEqual([]);
	expect(sections.next?.title).toBe("Festival");
	expect(titles(dated(sections))).toEqual(["Cena"]);
});

test("un periodo en curso con plan se ordena por el día del plan y puede ser lo próximo", () => {
	const sections = homeSections(
		[
			event("Concierto", { startDate: at(12, 27) }),
			event("Circo", {
				kind: "window",
				plannedAt: at(12, 21, 20),
				startDate: at(12, 1),
				endDate: new Date(2027, 0, 6),
			}),
			event("Cena", { startDate: at(12, 23) }),
		],
		{ now: NOW },
	);

	expect(sections.next?.title).toBe("Circo");
	expect(titles(dated(sections))).toEqual(["Cena", "Concierto"]);
});

test("un periodo con plan que acaba pronto se ordena por el plan, no por su inicio", () => {
	// No kind: treated as `window`.
	const sections = homeSections(
		[
			event("Expo", {
				plannedAt: at(12, 28),
				startDate: at(12, 22),
				endDate: at(12, 29),
			}),
			event("Cena", { startDate: at(12, 26) }),
		],
		{ now: NOW },
	);

	expect(sections.anytime).toEqual([]);
	expect(sections.next?.title).toBe("Cena");
	expect(titles(dated(sections))).toEqual(["Expo"]);
});

test("un evento de varios días con plan se ordena por el plan", () => {
	const sections = homeSections(
		[
			event("Teatro", { startDate: at(12, 28) }),
			event("Festival", {
				kind: "multiDay",
				plannedAt: at(12, 27),
				startDate: at(12, 22),
				endDate: at(12, 29),
			}),
			event("Cena", { startDate: at(12, 24) }),
		],
		{ now: NOW },
	);

	expect(sections.anytime).toEqual([]);
	expect(sections.next?.title).toBe("Cena");
	expect(titles(dated(sections))).toEqual(["Festival", "Teatro"]);
});
