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
