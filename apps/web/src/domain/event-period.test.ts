import { expect, test } from "vitest";
import { eventSchema } from "./event.js";
import {
	completeEnd,
	DEFAULT_TIMED_DURATION_MS,
	defaultEnd,
	hasOnlyStart,
	writableEventSchema,
} from "./event-period.js";

/** Local date and time, so the test doesn't depend on the runner's zone. */
const at = (
	year: number,
	month: number,
	dayOfMonth: number,
	hour = 0,
	minute = 0,
) => new Date(year, month - 1, dayOfMonth, hour, minute);

// ── defaultEnd ───────────────────────────────────────────────────────────────

test("un inicio de día completo acaba el mismo día", () => {
	expect(defaultEnd(at(2026, 7, 4), true)).toEqual(at(2026, 7, 4));
});

test("un inicio con hora acaba una hora después", () => {
	expect(DEFAULT_TIMED_DURATION_MS).toBe(60 * 60 * 1000);
	expect(defaultEnd(at(2026, 7, 4, 19, 30), false)).toEqual(
		at(2026, 7, 4, 20, 30),
	);
});

test("una hora tarde pasa al día siguiente", () => {
	expect(defaultEnd(at(2026, 12, 31, 23, 30), false)).toEqual(
		at(2027, 1, 1, 0, 30),
	);
});

test("defaultEnd devuelve una fecha nueva, no la del inicio", () => {
	const start = at(2026, 7, 4);
	expect(defaultEnd(start, true)).not.toBe(start);
});

// ── completeEnd ──────────────────────────────────────────────────────────────

test("completeEnd rellena el fin de un evento con solo inicio", () => {
	expect(
		completeEnd({ startDate: at(2026, 7, 4), endDate: null, allDay: true }),
	).toEqual({
		startDate: at(2026, 7, 4),
		endDate: at(2026, 7, 4),
		allDay: true,
	});
	expect(
		completeEnd({
			startDate: at(2026, 7, 4, 21),
			endDate: undefined,
			allDay: false,
		}),
	).toEqual({
		startDate: at(2026, 7, 4, 21),
		endDate: at(2026, 7, 4, 22),
		allDay: false,
	});
});

test("completeEnd deja igual lo que no tiene solo inicio", () => {
	const both = {
		startDate: at(2026, 7, 4),
		endDate: at(2026, 7, 6),
		allDay: true,
	};
	const onlyEnd = { startDate: null, endDate: at(2026, 7, 6), allDay: true };
	const none = { startDate: null, endDate: null, allDay: true };
	expect(completeEnd(both)).toBe(both);
	expect(completeEnd(onlyEnd)).toBe(onlyEnd);
	expect(completeEnd(none)).toBe(none);
});

// ── hasOnlyStart ─────────────────────────────────────────────────────────────

test("hasOnlyStart solo es cierto con inicio y sin fin", () => {
	expect(hasOnlyStart({ startDate: at(2026, 7, 4), endDate: null })).toBe(true);
	expect(hasOnlyStart({ startDate: at(2026, 7, 4) })).toBe(true);
	expect(
		hasOnlyStart({ startDate: at(2026, 7, 4), endDate: at(2026, 7, 4) }),
	).toBe(false);
	expect(hasOnlyStart({ startDate: null, endDate: at(2026, 7, 4) })).toBe(
		false,
	);
	expect(hasOnlyStart({})).toBe(false);
});

// ── writableEventSchema ──────────────────────────────────────────────────────

const base = {
	title: "Concierto de verano",
	description: "",
	location: "",
	userId: "victima-uid",
	memberIds: ["victima-uid"],
	roles: {},
};

const write = (extra: Record<string, unknown>) =>
	writableEventSchema().safeParse({ ...base, ...extra });

test("al guardar se admiten los tres casos: sin fechas, solo fin, inicio y fin", () => {
	expect(write({}).success).toBe(true);
	expect(write({ endDate: at(2026, 7, 4) }).success).toBe(true);
	expect(
		write({ startDate: at(2026, 7, 4), endDate: at(2026, 7, 4) }).success,
	).toBe(true);
});

test("al guardar se rechaza un evento con solo inicio, señalando el fin", () => {
	const result = write({ startDate: at(2026, 7, 4), endDate: null });
	expect(result.success).toBe(false);
	expect(result.error?.issues[0]?.path).toEqual(["endDate"]);
});

test("al guardar se sigue rechazando un fin antes del inicio", () => {
	expect(
		write({ startDate: at(2026, 7, 5), endDate: at(2026, 7, 4) }).success,
	).toBe(false);
});

test("leer sigue admitiendo un evento heredado con solo inicio", () => {
	// The rule is for writing. The read schema also validates what comes from
	// Firestore, and rejecting there would drop every legacy event from the
	// listing until the migration completes it.
	expect(
		eventSchema().safeParse({ ...base, startDate: at(2026, 7, 4) }).success,
	).toBe(true);
});

// ── writableEventSchema: kind and plannedAt (HU-920) ─────────────────────────

test("al guardar se rechaza plannedAt cuando kind es multiDay", () => {
	const result = write({
		kind: "multiDay",
		startDate: at(2026, 7, 7),
		endDate: at(2026, 7, 10),
		plannedAt: at(2026, 7, 8, 19, 0),
	});
	expect(result.success).toBe(false);
	expect(result.error?.issues[0]?.path).toEqual(["plannedAt"]);
});

test("al guardar se rechaza plannedAt con kind multiDay incluso en un solo día", () => {
	const result = write({
		kind: "multiDay",
		startDate: at(2026, 7, 7),
		endDate: at(2026, 7, 7),
		plannedAt: at(2026, 7, 7, 19, 0),
	});
	expect(result.success).toBe(false);
	expect(result.error?.issues[0]?.path).toEqual(["plannedAt"]);
});

test("al guardar se admite kind multiDay sin plannedAt", () => {
	expect(
		write({
			kind: "multiDay",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}).success,
	).toBe(true);
	expect(
		write({
			kind: "multiDay",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
			plannedAt: null,
		}).success,
	).toBe(true);
});

test.each([
	["primer día a las 00:00", at(2026, 7, 7, 0, 0)],
	["primer día a las 23:59", at(2026, 7, 7, 23, 59)],
	["día intermedio", at(2026, 7, 8, 12, 30)],
	["último día a las 00:00", at(2026, 7, 10, 0, 0)],
	["último día a las 23:59", at(2026, 7, 10, 23, 59)],
])(
	"al guardar se admite plannedAt dentro del periodo por día local (%s)",
	(_, plannedAt) => {
		const result = write({
			kind: "window",
			startDate: at(2026, 7, 7, 10, 0),
			endDate: at(2026, 7, 10, 20, 0),
			plannedAt,
		});
		expect(result.success).toBe(true);
	},
);

test("al guardar un evento de un solo día admite plannedAt a cualquier hora de ese día local", () => {
	expect(
		write({
			startDate: at(2026, 7, 7, 10, 0),
			endDate: at(2026, 7, 7, 12, 0),
			plannedAt: at(2026, 7, 7, 8, 0),
		}).success,
	).toBe(true);
	expect(
		write({
			startDate: at(2026, 7, 7, 10, 0),
			endDate: at(2026, 7, 7, 12, 0),
			plannedAt: at(2026, 7, 7, 23, 59),
		}).success,
	).toBe(true);
});

test("al guardar un evento de varios días sin kind se trata como window (ADR 0032) y admite plannedAt en rango", () => {
	const result = write({
		startDate: at(2026, 11, 20),
		endDate: at(2027, 1, 6),
		plannedAt: at(2026, 12, 5, 18, 0),
	});
	expect(result.success).toBe(true);
});

test.each([
	["un día antes a las 23:59", at(2026, 7, 6, 23, 59)],
	["un día después a las 00:00", at(2026, 7, 11, 0, 0)],
])(
	"al guardar se rechaza plannedAt fuera del periodo por día local (%s)",
	(_, plannedAt) => {
		const result = write({
			kind: "window",
			startDate: at(2026, 7, 7, 10, 0),
			endDate: at(2026, 7, 10, 20, 0),
			plannedAt,
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues[0]?.path).toEqual(["plannedAt"]);
	},
);

test("al guardar se compara plannedAt por día local y no por día UTC", () => {
	// In America/Santiago (UTC-3 in December), 2026-12-25 22:00 local is 2026-12-26 01:00 UTC.
	const lateEveningLocal = at(2026, 12, 25, 22, 0);

	expect(
		write({
			kind: "window",
			startDate: at(2026, 12, 25),
			endDate: at(2026, 12, 25),
			plannedAt: lateEveningLocal,
		}).success,
	).toBe(true);

	const outsideLocalDay = write({
		kind: "window",
		startDate: at(2026, 12, 26),
		endDate: at(2026, 12, 27),
		plannedAt: lateEveningLocal,
	});
	expect(outsideLocalDay.success).toBe(false);
	expect(outsideLocalDay.error?.issues[0]?.path).toEqual(["plannedAt"]);
});

test("al guardar se rechaza plannedAt cuando no hay periodo completo", () => {
	const noDates = write({
		kind: "window",
		plannedAt: at(2026, 7, 7, 18, 0),
	});
	const onlyEnd = write({
		kind: "window",
		endDate: at(2026, 7, 7),
		plannedAt: at(2026, 7, 7, 18, 0),
	});
	expect(noDates.success).toBe(false);
	expect(noDates.error?.issues[0]?.path).toEqual(["plannedAt"]);
	expect(onlyEnd.success).toBe(false);
	expect(onlyEnd.error?.issues[0]?.path).toEqual(["plannedAt"]);
});

test("al guardar un periodo invertido con plannedAt falla sin lanzar excepción", () => {
	const result = write({
		kind: "window",
		startDate: at(2026, 7, 10),
		endDate: at(2026, 7, 7),
		plannedAt: at(2026, 7, 8, 18, 0),
	});
	expect(result.success).toBe(false);
});

test("al guardar se admite plannedDurationMin válido con plannedAt y se rechaza fuera de 15..1440", () => {
	expect(
		write({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
			plannedAt: at(2026, 7, 8, 18, 0),
			plannedDurationMin: 90,
		}).success,
	).toBe(true);
	expect(
		write({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
			plannedAt: at(2026, 7, 8, 18, 0),
			plannedDurationMin: 14,
		}).success,
	).toBe(false);
	expect(
		write({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
			plannedAt: at(2026, 7, 8, 18, 0),
			plannedDurationMin: 1441,
		}).success,
	).toBe(false);
});

// ── writableEventSchema: shifts and closedDays (HU-1042, ADR 0041) ──────────

const sampleShift = {
	startDate: at(2027, 1, 4),
	endDate: at(2027, 1, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

test("al guardar se admiten shifts y closedDays en eventos window o sin kind", () => {
	expect(
		write({
			kind: "window",
			startDate: at(2027, 1, 4),
			endDate: at(2027, 1, 15),
			shifts: [sampleShift],
			closedDays: [at(2027, 1, 6)],
		}).success,
	).toBe(true);
	expect(
		write({
			startDate: at(2027, 1, 4),
			endDate: at(2027, 1, 15),
			shifts: [sampleShift],
			closedDays: [at(2027, 1, 6)],
		}).success,
	).toBe(true);
});

test("al guardar se rechazan shifts o closedDays cuando kind es multiDay (ADR 0041)", () => {
	const withShifts = write({
		kind: "multiDay",
		startDate: at(2027, 1, 4),
		endDate: at(2027, 1, 15),
		shifts: [sampleShift],
	});
	const withClosedDays = write({
		kind: "multiDay",
		startDate: at(2027, 1, 4),
		endDate: at(2027, 1, 15),
		closedDays: [at(2027, 1, 6)],
	});
	const withoutHours = write({
		kind: "multiDay",
		startDate: at(2027, 1, 4),
		endDate: at(2027, 1, 15),
	});

	expect(withShifts.success).toBe(false);
	expect(withClosedDays.success).toBe(false);
	expect(withoutHours.success).toBe(true);
});
