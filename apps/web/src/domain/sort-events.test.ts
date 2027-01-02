import { expect, test } from "vitest";
import type { PlanuEvent } from "./event.js";
import {
	groupEvents,
	groupOf,
	shouldRevealPast,
	sortEvents,
} from "./sort-events.js";

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

const event = (overrides: Partial<PlanuEvent> = {}): PlanuEvent => ({
	title: "Concierto",
	description: "Música en directo",
	location: "Madrid",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const titles = (events: readonly PlanuEvent[]) => events.map((e) => e.title);

// ── Sort by start date ───────────────────────────────────────────────────────

test("por fecha de inicio: lo más próximo primero, sin fecha al final", () => {
	const events = [
		event({ title: "Sin fecha" }),
		event({ title: "Tarde", startDate: day("2026-09-10") }),
		event({ title: "Pronto", startDate: day("2026-09-01") }),
		event({ title: "Medio", startDate: day("2026-09-05") }),
	];

	expect(titles(sortEvents(events))).toEqual([
		"Pronto",
		"Medio",
		"Tarde",
		"Sin fecha",
	]);
});

test("no toca el array que recibe", () => {
	const events = [
		event({ title: "Tarde", startDate: day("2026-09-10") }),
		event({ title: "Pronto", startDate: day("2026-09-01") }),
	];

	sortEvents(events);
	expect(titles(events)).toEqual(["Tarde", "Pronto"]);
});

test("un evento sólo con fin se ordena por ese fin", () => {
	// Same semantics as `filterEvents`: with only one end, that end stands
	// in for both.
	const events = [
		event({ title: "Con inicio", startDate: day("2026-09-05") }),
		event({ title: "Sólo fin", endDate: day("2026-09-01") }),
	];

	expect(titles(sortEvents(events))).toEqual(["Sólo fin", "Con inicio"]);
});

// ── Ties ──────────────────────────────────────────────────────────────────────

test("con la misma fecha desempata por título", () => {
	const events = [
		event({ title: "Taller", startDate: day("2026-09-01") }),
		event({ title: "Apertura", startDate: day("2026-09-01") }),
		event({ title: "Comida", startDate: day("2026-09-01") }),
	];

	expect(titles(sortEvents(events))).toEqual(["Apertura", "Comida", "Taller"]);
});

test("el desempate por título usa el orden alfabético del idioma", () => {
	// A plain code-unit comparison would put "ñ" after "z" and "Zapato" first.
	const events = [
		event({ title: "Zapato" }),
		event({ title: "ñandú" }),
		event({ title: "nube" }),
		event({ title: "arroz" }),
	];

	expect(titles(sortEvents(events, "es"))).toEqual([
		"arroz",
		"nube",
		"ñandú",
		"Zapato",
	]);
});

// ── Groups ────────────────────────────────────────────────────────────────────

const NOW = day("2026-06-15");

test("pasado es haber terminado, no haber empezado", () => {
	const enCurso = event({
		title: "Congreso",
		startDate: day("2026-06-14"),
		endDate: day("2026-06-17"),
	});
	const terminado = event({
		title: "Feria",
		startDate: day("2026-06-01"),
		endDate: day("2026-06-02"),
	});

	expect(groupOf(enCurso, NOW)).toBe("upcoming");
	expect(groupOf(terminado, NOW)).toBe("past");
});

test("lo que acaba justo en el instante de corte todavía es próximo", () => {
	// Inclusive boundary, same as the range one in `filterEvents`. Timed and
	// not all-day: the millisecond precision this test checks only makes
	// sense for a point-in-time appointment, not a whole day, which always
	// closes at the end of its local day (see the test below).
	const justo = event({
		startDate: day("2026-06-01"),
		endDate: NOW,
		allDay: false,
	});
	expect(groupOf(justo, NOW)).toBe("upcoming");

	const unMsAntes = event({
		startDate: day("2026-06-01"),
		endDate: new Date(NOW.getTime() - 1),
		allDay: false,
	});
	expect(groupOf(unMsAntes, NOW)).toBe("past");
});

test("sin ninguna de las dos fechas, grupo propio", () => {
	expect(groupOf(event({ startDate: null, endDate: null }), NOW)).toBe(
		"undated",
	);
});

test("tener una sola de las dos fechas ya es tener fecha", () => {
	// The same rule as `filterEvents`: only the one with neither date is
	// exempt from the range. With one, it's enough to place it in time.
	expect(groupOf(event({ startDate: day("2026-07-01") }), NOW)).toBe(
		"upcoming",
	);
	expect(groupOf(event({ endDate: day("2026-07-01") }), NOW)).toBe("upcoming");
	expect(groupOf(event({ endDate: day("2026-05-01") }), NOW)).toBe("past");
});

test("sin fin declarado, un evento con hora dura 2 horas", () => {
	const cena = event({
		title: "Cena",
		startDate: new Date(2026, 5, 15, 21, 0),
		allDay: false,
	});

	expect(groupOf(cena, new Date(2026, 5, 15, 22, 59))).toBe("upcoming");
	expect(groupOf(cena, new Date(2026, 5, 15, 23, 0))).toBe("upcoming");
	expect(groupOf(cena, new Date(2026, 5, 15, 23, 1))).toBe("past");
	// Days later it is past too, never "ongoing" forever.
	expect(groupOf(cena, new Date(2026, 5, 20, 12, 0))).toBe("past");
});

test("sin fin declarado, un evento de todo el día pasa al acabar ese día", () => {
	const dia = event({
		startDate: new Date(2026, 5, 15, 0, 0),
		allDay: true,
	});
	expect(groupOf(dia, new Date(2026, 5, 15, 23, 59))).toBe("upcoming");
	expect(groupOf(dia, new Date(2026, 5, 16, 0, 1))).toBe("past");
	// With a declared end that is past, it is past.
	expect(
		groupOf(
			event({
				startDate: day("2026-06-10"),
				endDate: day("2026-06-12"),
				allDay: false,
			}),
			NOW,
		),
	).toBe("past");
});

test("un evento de día completo de hoy sigue en próximos a las 23:59", () => {
	// The defect this task fixes: without the adjustment, an all-day
	// event's `endDate` is midnight, and at 00:01 it's already "past" for
	// the rest of the day it's actually happening on.
	const hoyMuyTarde = new Date(2026, 5, 15, 23, 59, 0);
	const diaCompletoDeHoy = event({
		title: "Feria",
		startDate: day("2026-06-15"),
		allDay: true,
	});

	expect(groupOf(diaCompletoDeHoy, hoyMuyTarde)).toBe("upcoming");

	// And it is past the next day, its whole day already consumed.
	const mananaTemprano = new Date(2026, 5, 16, 0, 1, 0);
	expect(groupOf(diaCompletoDeHoy, mananaTemprano)).toBe("past");
});

test("un día completo de varios días sigue en próximos hasta el final del último", () => {
	const diaCompleto = event({
		title: "Vacaciones",
		startDate: day("2026-06-10"),
		endDate: day("2026-06-12"),
		allDay: true,
	});

	expect(groupOf(diaCompleto, new Date(2026, 5, 12, 23, 59, 0))).toBe(
		"upcoming",
	);
	expect(groupOf(diaCompleto, new Date(2026, 5, 13, 0, 1, 0))).toBe("past");
});

test("con el fin antes del inicio manda el inicio", () => {
	// Inconsistent data that the schema now rejects, but that could have been
	// saved before it did. With `endDate` ruling, this event appeared **inside
	// the past fold under a future day's heading**, which is a screen that
	// contradicts itself. `eventSpan` collapses to the start; here, likewise.
	const incoherente = event({
		startDate: day("2026-06-20"),
		endDate: day("2026-06-10"),
	});

	expect(groupOf(incoherente, NOW)).toBe("upcoming");
});

test("los eventos sin fecha no se cuelan entre los fechados", () => {
	const events = [
		event({ title: "Sin fecha" }),
		event({ title: "Futuro", startDate: day("2026-07-01") }),
		// With a declared end: since `groupOf` respects the calendar's
		// semantics, an event with only a start never has a finish, so
		// "past" has to be said by giving when it ended.
		event({
			title: "Pasado",
			startDate: day("2026-05-01"),
			endDate: day("2026-05-02"),
		}),
	];

	const groups = groupEvents(events, { now: NOW });

	expect(titles(groups.upcoming)).toEqual(["Futuro"]);
	expect(titles(groups.past)).toEqual(["Pasado"]);
	expect(titles(groups.undated)).toEqual(["Sin fecha"]);
});

test("el orden por fecha vale dentro de cada grupo", () => {
	const events = [
		event({ title: "Futuro tarde", startDate: day("2026-08-01") }),
		event({ title: "Futuro pronto", startDate: day("2026-07-01") }),
		event({
			title: "Pasado reciente",
			startDate: day("2026-05-01"),
			endDate: day("2026-05-02"),
		}),
		event({
			title: "Pasado viejo",
			startDate: day("2026-01-01"),
			endDate: day("2026-01-02"),
		}),
	];

	const groups = groupEvents(events, { now: NOW });

	expect(titles(groups.upcoming)).toEqual(["Futuro pronto", "Futuro tarde"]);
	expect(titles(groups.past)).toEqual(["Pasado viejo", "Pasado reciente"]);
});

test("agrupar no pierde ningún evento", () => {
	const events = [
		event({ title: "A" }),
		event({ title: "B", startDate: day("2026-07-01") }),
		event({ title: "C", startDate: day("2026-05-01") }),
	];

	const groups = groupEvents(events, { now: NOW });
	const total =
		groups.upcoming.length + groups.past.length + groups.undated.length;

	expect(total).toBe(events.length);
});

// ── Opening the past group ──────────────────────────────────────────────────

const disclosure = (
	counts: Partial<Parameters<typeof shouldRevealPast>[0]> = {},
) => ({ upcoming: 0, undated: 0, past: 0, narrowed: false, ...counts });

test("sin pasados no hay nada que abrir", () => {
	expect(shouldRevealPast(disclosure({ upcoming: 3 }))).toBe(false);
});

test("plegado cuando hay otros grupos y nadie ha pedido nada", () => {
	expect(shouldRevealPast(disclosure({ upcoming: 2, past: 5 }))).toBe(false);
	expect(shouldRevealPast(disclosure({ undated: 1, past: 5 }))).toBe(false);
});

test("abierto si los pasados son lo único que hay", () => {
	// Otherwise the page ends up with a closed accordion strip and zero
	// cards, without even reaching the empty-list message.
	expect(shouldRevealPast(disclosure({ past: 3 }))).toBe(true);
});

test("abierto si el usuario ha buscado o ha filtrado por fechas", () => {
	// Three already-finished events that match the search can't be left
	// hidden: answering an explicit question with a closed drawer is not
	// answering it.
	expect(
		shouldRevealPast(disclosure({ upcoming: 2, past: 3, narrowed: true })),
	).toBe(true);
});

test("buscar no abre un pliegue que no tiene nada dentro", () => {
	expect(
		shouldRevealPast(disclosure({ upcoming: 2, past: 0, narrowed: true })),
	).toBe(false);
});
