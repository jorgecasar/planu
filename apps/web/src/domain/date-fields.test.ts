import { expect, test } from "vitest";
import {
	type DateFields,
	followStart,
	fromDateFields,
	toDateFields,
} from "./date-fields.js";

const empty: DateFields = {
	startDate: "",
	startTime: "",
	endDate: "",
	endTime: "",
};

/** Local date and time, so the test doesn't depend on the runner's zone. */
const at = (
	year: number,
	month: number,
	dayOfMonth: number,
	hour = 0,
	minute = 0,
) => new Date(year, month - 1, dayOfMonth, hour, minute);

// ── fromDateFields ───────────────────────────────────────────────────────────

test("sin ningún campo no hay fechas y el evento es de día completo", () => {
	expect(fromDateFields(empty)).toEqual({
		startDate: null,
		endDate: null,
		allDay: true,
	});
});

test("sólo fechas: día completo, a medianoche local", () => {
	expect(
		fromDateFields({
			...empty,
			startDate: "2026-07-04",
			endDate: "2026-07-05",
		}),
	).toEqual({
		startDate: at(2026, 7, 4),
		endDate: at(2026, 7, 5),
		allDay: true,
	});
});

test("el día del cambio de hora, sin medianoche, sigue siendo ese día", () => {
	// The test script pins TZ=America/Santiago: on 2026-09-06 clocks jump from
	// 00:00 to 01:00, so local midnight doesn't exist that day.
	const { startDate, allDay } = fromDateFields({
		...empty,
		startDate: "2026-09-06",
	});
	expect(allDay).toBe(true);
	expect([
		startDate?.getFullYear(),
		startDate?.getMonth(),
		startDate?.getDate(),
	]).toEqual([2026, 8, 6]);
});

test("con hora de inicio el evento entero pasa a tener hora", () => {
	expect(
		fromDateFields({
			...empty,
			startDate: "2026-07-04",
			startTime: "19:30",
			endDate: "2026-07-04",
		}),
	).toEqual({
		startDate: at(2026, 7, 4, 19, 30),
		endDate: at(2026, 7, 4),
		allDay: false,
	});
});

test("basta la hora de fin para que tenga hora", () => {
	expect(
		fromDateFields({ ...empty, endDate: "2026-07-04", endTime: "23:00" }),
	).toEqual({ startDate: null, endDate: at(2026, 7, 4, 23), allDay: false });
});

test("una hora sin ninguna fecha sigue siendo de día completo", () => {
	expect(
		fromDateFields({ ...empty, startTime: "10:00", endTime: "11:00" }),
	).toEqual({ startDate: null, endDate: null, allDay: true });
});

// ── toDateFields ─────────────────────────────────────────────────────────────

test("un evento con hora rellena los cuatro campos", () => {
	expect(
		toDateFields({
			startDate: at(2026, 7, 4, 19, 30),
			endDate: at(2026, 7, 4, 23),
			allDay: false,
		}),
	).toEqual({
		startDate: "2026-07-04",
		startTime: "19:30",
		endDate: "2026-07-04",
		endTime: "23:00",
	});
});

test("de día completo, o sin la bandera, deja vacías las horas", () => {
	const period = { startDate: at(2026, 7, 4, 9), endDate: null };
	const expected = { ...empty, startDate: "2026-07-04" };
	expect(toDateFields({ ...period, allDay: true })).toEqual(expected);
	expect(toDateFields(period)).toEqual(expected);
});

test("un borrador vacío deja vacíos los cuatro campos", () => {
	expect(toDateFields({})).toEqual(empty);
});

test("ida y vuelta conserva un periodo con hora", () => {
	const period = {
		startDate: at(2026, 7, 4, 19, 30),
		endDate: at(2026, 7, 5, 1, 15),
		allDay: false,
	};
	expect(fromDateFields(toDateFields(period))).toEqual(period);
});

// ── followStart (HU-786) ─────────────────────────────────────────────────────

test("poner la fecha de inicio con el fin vacío pone el fin ese mismo día", () => {
	expect(followStart({ ...empty, startDate: "2026-07-04" }, true)).toEqual({
		...empty,
		startDate: "2026-07-04",
		endDate: "2026-07-04",
	});
});

test("poner la hora de inicio pone la de fin una hora después", () => {
	expect(
		followStart(
			{
				startDate: "2026-07-04",
				startTime: "19:30",
				endDate: "2026-07-04",
				endTime: "",
			},
			true,
		),
	).toEqual({
		startDate: "2026-07-04",
		startTime: "19:30",
		endDate: "2026-07-04",
		endTime: "20:30",
	});
});

test("a las 23:30 el fin automático pasa al día siguiente", () => {
	expect(
		followStart(
			{ ...empty, startDate: "2026-12-31", startTime: "23:30" },
			true,
		),
	).toEqual({
		startDate: "2026-12-31",
		startTime: "23:30",
		endDate: "2027-01-01",
		endTime: "00:30",
	});
});

test("mover el inicio arrastra un fin que sigue siendo el automático", () => {
	expect(
		followStart(
			{
				startDate: "2026-07-10",
				startTime: "21:00",
				endDate: "2026-07-04",
				endTime: "20:30",
			},
			true,
		),
	).toEqual({
		startDate: "2026-07-10",
		startTime: "21:00",
		endDate: "2026-07-10",
		endTime: "22:00",
	});
});

test("quitar la hora de inicio con el fin automático lo vuelve de día completo", () => {
	expect(
		followStart(
			{
				startDate: "2026-07-04",
				startTime: "",
				endDate: "2026-07-04",
				endTime: "20:30",
			},
			true,
		),
	).toEqual({ ...empty, startDate: "2026-07-04", endDate: "2026-07-04" });
});

test("un fin que la persona eligió no se toca", () => {
	const fields: DateFields = {
		startDate: "2026-07-04",
		startTime: "",
		endDate: "2026-07-15",
		endTime: "",
	};
	expect(followStart(fields, false)).toBe(fields);
});

test("con un fin elegido el mismo día y sin hora, poner hora de inicio pone la de fin", () => {
	// Otherwise the end would read as midnight, before the start.
	expect(
		followStart(
			{
				startDate: "2026-07-04",
				startTime: "19:30",
				endDate: "2026-07-04",
				endTime: "",
			},
			false,
		),
	).toEqual({
		startDate: "2026-07-04",
		startTime: "19:30",
		endDate: "2026-07-04",
		endTime: "20:30",
	});
});

test("sin fecha de inicio no hay nada que seguir", () => {
	const fields: DateFields = {
		...empty,
		startTime: "19:30",
		endDate: "2026-07-04",
	};
	expect(followStart(fields, true)).toBe(fields);
});
