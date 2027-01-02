import { expect, test } from "vitest";

type EventKind = "multiDay" | "window";

type EventPlanInput = {
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	kind?: EventKind | undefined;
	plannedAt?: Date | null | undefined;
	plannedDurationMin?: number | undefined;
};

type EventPlanModule = {
	isMultiDaySpan?: (event: EventPlanInput) => boolean;
	effectiveKind?: (event: EventPlanInput) => EventKind;
	needsKindQuestion?: (event: EventPlanInput) => boolean;
	plannedEnd?: (event: EventPlanInput) => Date | undefined;
};

const MODULE = "./event-plan.js";

async function loadEventPlan(): Promise<EventPlanModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as EventPlanModule;
	} catch {
		// Module does not exist yet before implementation.
		return {};
	}
}

/** Local date and time, so assertions don't depend on the runner's zone. */
const at = (
	year: number,
	month: number,
	dayOfMonth: number,
	hour = 0,
	minute = 0,
	second = 0,
	ms = 0,
) => new Date(year, month - 1, dayOfMonth, hour, minute, second, ms);

// ── isMultiDaySpan ───────────────────────────────────────────────────────────

test("isMultiDaySpan devuelve false si inicio y fin caen en el mismo día local", async () => {
	const { isMultiDaySpan } = await loadEventPlan();
	expect(isMultiDaySpan).toBeDefined();
	if (!isMultiDaySpan) return;

	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 4, 0, 0),
			endDate: at(2026, 7, 4, 23, 59, 59, 999),
		}),
	).toBe(false);
	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 4, 10, 0),
			endDate: at(2026, 7, 4, 10, 0),
		}),
	).toBe(false);
});

test("isMultiDaySpan compara por día local y no por día UTC", async () => {
	// In America/Santiago (UTC-3 in December), 20:00 and 22:00 local straddle UTC midnight.
	const { isMultiDaySpan } = await loadEventPlan();
	expect(isMultiDaySpan).toBeDefined();
	if (!isMultiDaySpan) return;

	expect(
		isMultiDaySpan({
			startDate: at(2026, 12, 25, 20, 0),
			endDate: at(2026, 12, 25, 22, 0),
		}),
	).toBe(false);
});

test("isMultiDaySpan devuelve true al cruzar medianoche local aunque dure menos de 24 h", async () => {
	const { isMultiDaySpan } = await loadEventPlan();
	expect(isMultiDaySpan).toBeDefined();
	if (!isMultiDaySpan) return;

	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 4, 23, 0),
			endDate: at(2026, 7, 5, 1, 0),
		}),
	).toBe(true);
	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 4, 0, 0),
			endDate: at(2026, 7, 5, 0, 0),
		}),
	).toBe(true);
});

test("isMultiDaySpan cruza cambio de mes y de año", async () => {
	const { isMultiDaySpan } = await loadEventPlan();
	expect(isMultiDaySpan).toBeDefined();
	if (!isMultiDaySpan) return;

	expect(
		isMultiDaySpan({
			startDate: at(2026, 12, 31, 23, 0),
			endDate: at(2027, 1, 1, 1, 0),
		}),
	).toBe(true);
});

test("isMultiDaySpan devuelve false con fechas invertidas, ausentes, parciales o inválidas", async () => {
	const { isMultiDaySpan } = await loadEventPlan();
	expect(isMultiDaySpan).toBeDefined();
	if (!isMultiDaySpan) return;

	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 10),
			endDate: at(2026, 7, 7),
		}),
	).toBe(false);
	expect(isMultiDaySpan({})).toBe(false);
	expect(isMultiDaySpan({ startDate: null, endDate: null })).toBe(false);
	expect(isMultiDaySpan({ startDate: at(2026, 7, 4) })).toBe(false);
	expect(isMultiDaySpan({ endDate: at(2026, 7, 4) })).toBe(false);
	expect(
		isMultiDaySpan({
			startDate: new Date("invalid"),
			endDate: at(2026, 7, 5),
		}),
	).toBe(false);
	expect(
		isMultiDaySpan({
			startDate: at(2026, 7, 4),
			endDate: new Date("invalid"),
		}),
	).toBe(false);
});

// ── effectiveKind ────────────────────────────────────────────────────────────

test("effectiveKind respeta el kind explícito cuando está presente", async () => {
	const { effectiveKind } = await loadEventPlan();
	expect(effectiveKind).toBeDefined();
	if (!effectiveKind) return;

	expect(
		effectiveKind({
			kind: "multiDay",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe("multiDay");
	expect(
		effectiveKind({
			kind: "multiDay",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 7),
		}),
	).toBe("multiDay");
	expect(
		effectiveKind({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe("window");
	expect(
		effectiveKind({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 7),
		}),
	).toBe("window");
});

test("effectiveKind usa window por defecto cuando kind falta (ADR 0032)", async () => {
	const { effectiveKind } = await loadEventPlan();
	expect(effectiveKind).toBeDefined();
	if (!effectiveKind) return;

	expect(
		effectiveKind({
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe("window");
	expect(
		effectiveKind({
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 7),
		}),
	).toBe("window");
	expect(effectiveKind({})).toBe("window");
	expect(effectiveKind({ startDate: at(2026, 7, 7) })).toBe("window");
	expect(effectiveKind({ endDate: at(2026, 7, 7) })).toBe("window");
});

// ── needsKindQuestion ────────────────────────────────────────────────────────

test("needsKindQuestion es true solo para eventos de varios días sin kind", async () => {
	const { needsKindQuestion } = await loadEventPlan();
	expect(needsKindQuestion).toBeDefined();
	if (!needsKindQuestion) return;

	expect(
		needsKindQuestion({
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe(true);
	expect(
		needsKindQuestion({
			kind: undefined,
			startDate: at(2026, 7, 4, 23, 0),
			endDate: at(2026, 7, 5, 1, 0),
		}),
	).toBe(true);
});

test("needsKindQuestion es false cuando kind ya está definido o no es de varios días", async () => {
	const { needsKindQuestion } = await loadEventPlan();
	expect(needsKindQuestion).toBeDefined();
	if (!needsKindQuestion) return;

	expect(
		needsKindQuestion({
			kind: "multiDay",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe(false);
	expect(
		needsKindQuestion({
			kind: "window",
			startDate: at(2026, 7, 7),
			endDate: at(2026, 7, 10),
		}),
	).toBe(false);
	expect(
		needsKindQuestion({
			startDate: at(2026, 7, 7, 0, 0),
			endDate: at(2026, 7, 7, 23, 59),
		}),
	).toBe(false);
	expect(needsKindQuestion({})).toBe(false);
	expect(needsKindQuestion({ startDate: at(2026, 7, 7) })).toBe(false);
	expect(needsKindQuestion({ endDate: at(2026, 7, 7) })).toBe(false);
	expect(
		needsKindQuestion({
			startDate: at(2026, 7, 10),
			endDate: at(2026, 7, 7),
		}),
	).toBe(false);
});

// ── plannedEnd ───────────────────────────────────────────────────────────────

test("plannedEnd devuelve undefined sin plannedAt válido aunque haya duración", async () => {
	const { plannedEnd } = await loadEventPlan();
	expect(plannedEnd).toBeDefined();
	if (!plannedEnd) return;

	expect(plannedEnd({})).toBeUndefined();
	expect(plannedEnd({ plannedAt: null })).toBeUndefined();
	expect(plannedEnd({ plannedDurationMin: 90 })).toBeUndefined();
	expect(
		plannedEnd({ plannedAt: null, plannedDurationMin: 90 }),
	).toBeUndefined();
	expect(plannedEnd({ plannedAt: new Date("invalid") })).toBeUndefined();
});

test("plannedEnd aplica 120 minutos cuando hay plannedAt sin plannedDurationMin", async () => {
	const { plannedEnd } = await loadEventPlan();
	expect(plannedEnd).toBeDefined();
	if (!plannedEnd) return;

	const plannedAt = at(2026, 7, 8, 19, 0);
	const result = plannedEnd({ plannedAt });

	expect(result).toEqual(new Date(plannedAt.getTime() + 120 * 60 * 1000));
	expect(result).not.toBe(plannedAt);
});

test("plannedEnd respeta plannedDurationMin en límites y valores intermedios", async () => {
	const { plannedEnd } = await loadEventPlan();
	expect(plannedEnd).toBeDefined();
	if (!plannedEnd) return;

	const plannedAt = at(2026, 7, 8, 19, 0);

	expect(plannedEnd({ plannedAt, plannedDurationMin: 15 })).toEqual(
		new Date(plannedAt.getTime() + 15 * 60 * 1000),
	);
	expect(plannedEnd({ plannedAt, plannedDurationMin: 90 })).toEqual(
		new Date(plannedAt.getTime() + 90 * 60 * 1000),
	);
	expect(plannedEnd({ plannedAt, plannedDurationMin: 1440 })).toEqual(
		new Date(plannedAt.getTime() + 1440 * 60 * 1000),
	);
});

test("plannedEnd puede cruzar medianoche y mantiene milisegundos exactos en cambio de horario", async () => {
	const { plannedEnd } = await loadEventPlan();
	expect(plannedEnd).toBeDefined();
	if (!plannedEnd) return;

	const lateNight = at(2026, 7, 10, 23, 30);
	expect(plannedEnd({ plannedAt: lateNight, plannedDurationMin: 120 })).toEqual(
		new Date(lateNight.getTime() + 120 * 60 * 1000),
	);

	// 2026-09-05 23:00 in America/Santiago sits right before the DST spring-forward transition.
	const beforeDst = at(2026, 9, 5, 23, 0);
	const afterDst = plannedEnd({
		plannedAt: beforeDst,
		plannedDurationMin: 120,
	});
	expect(afterDst?.getTime()).toBe(beforeDst.getTime() + 120 * 60 * 1000);
});
