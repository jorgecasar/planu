import { expect, expectTypeOf, test } from "vitest";
import { z } from "zod";
import { eventSchema, type PlanuEvent } from "./event.js";
import { MAX_TAGS } from "./tags.js";

/**
 * The bare minimum the schema requires, without `tags`.
 *
 * Deliberately **without** listing that key: the default these tests pin
 * down only showed up this way. `toEvent` used to list it by hand, which is
 * why the listing worked; the schema on its own rejected the whole document.
 */
const base = {
	title: "Concierto de verano",
	description: "",
	location: "",
	userId: "victima-uid",
	memberIds: ["victima-uid"],
	roles: {},
};

const parse = (extra: Record<string, unknown> = {}) =>
	eventSchema().safeParse({ ...base, ...extra });

test("un evento sin la clave tags valida y se queda sin etiquetas", () => {
	// This is the case for everything written before F6, and the one the
	// rules account for by leaving `tags` out of `hasAll`. Without the
	// `.optional()`, Zod 4 rejected it with `invalid_type` and the event
	// disappeared from the listing with a warning in the console.
	const result = parse();
	expect(result.success).toBe(true);
	expect(result.data?.tags).toEqual([]);
});

test("un tags a undefined es lo mismo que no traerlo", () => {
	const result = parse({ tags: undefined });
	expect(result.success).toBe(true);
	expect(result.data?.tags).toEqual([]);
});

test("un tags a null no tira el evento", () => {
	const result = parse({ tags: null });
	expect(result.success).toBe(true);
	expect(result.data?.tags).toEqual([]);
});

test("un tags que no es lista se descarta, no invalida el evento", () => {
	// The rules would already deny this on write, but the prototype's
	// documents never went through them.
	for (const basura of ["concierto", 42, { a: true }, true]) {
		const result = parse({ tags: basura });
		expect(result.success).toBe(true);
		expect(result.data?.tags).toEqual([]);
	}
});

test("de una lista mixta sobreviven sólo las cadenas válidas", () => {
	const result = parse({ tags: ["cine", 42, null, { a: 1 }, "  TEATRO  "] });
	expect(result.success).toBe(true);
	expect(result.data?.tags).toEqual(["cine", "teatro"]);
});

test("el esquema aplica el tope por evento a lo que lee", () => {
	// Here `MAX_TAGS` is what rules: these are one event's tags, not the
	// user's whole vocabulary.
	const muchas = Array.from({ length: MAX_TAGS + 3 }, (_, i) => `t${i}`);
	const result = parse({ tags: muchas });
	expect(result.data?.tags).toHaveLength(MAX_TAGS);
});

test("un título corto sigue invalidando el evento entero", () => {
	// Control: sanitizing `tags` is a deliberate exception, not a license for
	// the schema to let anything through.
	expect(parse({ title: "ab" }).success).toBe(false);
});

test("allDay por defecto es true (evento sin el campo)", () => {
	// Events predating this feature don't carry allDay and must be read
	// as all-day. default(true) guarantees it.
	const result = parse();
	expect(result.success).toBe(true);
	expect(result.data?.allDay).toBe(true);
});

test("allDay: false se acepta y se guarda como false", () => {
	const result = parse({ allDay: false });
	expect(result.success).toBe(true);
	expect(result.data?.allDay).toBe(false);
});

test("allDay: true explícito se acepta", () => {
	const result = parse({ allDay: true });
	expect(result.success).toBe(true);
	expect(result.data?.allDay).toBe(true);
});

test("allDay rechaza string", () => {
	const result = parse({ allDay: "true" });
	expect(result.success).toBe(false);
});

test("allDay rechaza number", () => {
	const result = parse({ allDay: 1 });
	expect(result.success).toBe(false);
});

test("infoUrl es opcional", () => {
	const result = parse();
	expect(result.success).toBe(true);
	expect(result.data?.infoUrl).toBeUndefined();
});

test("infoUrl acepta http y https, y quita los espacios", () => {
	expect(parse({ infoUrl: "http://example.com" }).success).toBe(true);
	const result = parse({ infoUrl: "  https://example.com/a?b=1  " });
	expect(result.data?.infoUrl).toBe("https://example.com/a?b=1");
});

test("infoUrl vacío vale: es quitar el enlace", () => {
	expect(parse({ infoUrl: "" }).success).toBe(true);
	expect(parse({ infoUrl: "   " }).data?.infoUrl).toBe("");
});

test.each([
	"javascript:alert(1)",
	"data:text/html,<script>alert(1)</script>",
	"ftp://example.com",
	"example.com",
	42,
])("infoUrl rechaza %j", (infoUrl) => {
	expect(parse({ infoUrl }).success).toBe(false);
});

test("infoUrl tiene tope de longitud, el mismo que las reglas", () => {
	const at = `https://example.com/${"a".repeat(2048 - 20)}`;
	expect(at).toHaveLength(2048);
	expect(parse({ infoUrl: at }).success).toBe(true);
	expect(parse({ infoUrl: `${at}a` }).success).toBe(false);
});

test("infoUrl mide el tope de 2048 en bytes UTF-8, igual que firestore.rules", () => {
	// "https://example.com/" is 20 ASCII bytes; each "é" is 2 UTF-8 bytes (1 UTF-16 unit).
	const at = `https://example.com/${"é".repeat(1014)}`;
	const over = `https://example.com/${"é".repeat(1015)}`;
	expect(new TextEncoder().encode(at).length).toBe(2048);
	expect(new TextEncoder().encode(over).length).toBe(2050);
	expect(parse({ infoUrl: at }).success).toBe(true);
	expect(parse({ infoUrl: over }).success).toBe(false);
});

test("description mide el tope de 5000 en bytes UTF-8, igual que firestore.rules", () => {
	const asciiAt = "a".repeat(5000);
	const asciiOver = "a".repeat(5001);
	// "é" takes 2 UTF-8 bytes but only 1 UTF-16 code unit.
	const multibyteAt = "é".repeat(2500);
	const multibyteOver = "é".repeat(2501);
	// "🎉" takes 4 UTF-8 bytes and 2 UTF-16 code units.
	const emojiAt = "🎉".repeat(1250);
	const emojiOver = "🎉".repeat(1251);

	expect(new TextEncoder().encode(multibyteAt).length).toBe(5000);
	expect(new TextEncoder().encode(multibyteOver).length).toBe(5002);
	expect(new TextEncoder().encode(emojiAt).length).toBe(5000);
	expect(new TextEncoder().encode(emojiOver).length).toBe(5004);

	expect(parse({ description: asciiAt }).success).toBe(true);
	expect(parse({ description: asciiOver }).success).toBe(false);
	expect(parse({ description: multibyteAt }).success).toBe(true);
	expect(parse({ description: multibyteOver }).success).toBe(false);
	expect(parse({ description: emojiAt }).success).toBe(true);
	expect(parse({ description: emojiOver }).success).toBe(false);
});

test("isPublic por defecto es false (evento sin el campo)", () => {
	const result = parse();
	expect(result.success).toBe(true);
	expect(result.data?.isPublic).toBe(false);
});

test("isPublic a undefined es lo mismo que no traerlo", () => {
	const result = parse({ isPublic: undefined });
	expect(result.success).toBe(true);
	expect(result.data?.isPublic).toBe(false);
});

test("isPublic: true explícito se acepta", () => {
	const result = parse({ isPublic: true });
	expect(result.success).toBe(true);
	expect(result.data?.isPublic).toBe(true);
});

test("isPublic: false se acepta y se guarda como false", () => {
	const result = parse({ isPublic: false });
	expect(result.success).toBe(true);
	expect(result.data?.isPublic).toBe(false);
});

test("isPublic rechaza string", () => {
	const result = parse({ isPublic: "true" });
	expect(result.success).toBe(false);
});

test("isPublic rechaza number", () => {
	const result = parse({ isPublic: 1 });
	expect(result.success).toBe(false);
});

test("isPublic es z.boolean().default(false), sin optional por fuera", () => {
	const field = eventSchema().shape.isPublic;
	const parsed = parse();

	expect(field).toBeInstanceOf(z.ZodDefault);
	expect(field).not.toBeInstanceOf(z.ZodOptional);
	expect(field.def.type).toBe("default");
	expect(field.unwrap()).toBeInstanceOf(z.ZodBoolean);
	expect(field.safeParse(undefined)).toEqual({ success: true, data: false });
	expect(parsed.success).toBe(true);
	expect(parsed.data?.isPublic).toBe(false);
	expectTypeOf<PlanuEvent["isPublic"]>().toEqualTypeOf<boolean>();
});

// ── kind, plannedAt, plannedDurationMin (HU-920) ─────────────────────────────

test("kind es opcional y no tiene valor por defecto en el esquema", () => {
	const field = eventSchema().shape.kind;
	const omitted = parse();
	const explicitUndefined = parse({ kind: undefined });

	expect(field).toBeDefined();
	expect(field).not.toBeInstanceOf(z.ZodDefault);
	expect(omitted.success).toBe(true);
	expect(omitted.data?.kind).toBeUndefined();
	expect(explicitUndefined.success).toBe(true);
	expect(explicitUndefined.data?.kind).toBeUndefined();
	expectTypeOf<PlanuEvent["kind"]>().toEqualTypeOf<
		"multiDay" | "window" | undefined
	>();
});

test.each(["multiDay", "window"] as const)("kind acepta %j", (kind) => {
	const result = parse({ kind });
	expect(result.success).toBe(true);
	expect(result.data?.kind).toBe(kind);
});

test.each(["single", "", "MULTIDAY", "WINDOW", 42, true, "__proto__"])(
	"kind rechaza %j",
	(kind) => {
		expect(parse({ kind }).success).toBe(false);
	},
);

test("plannedAt es opcional, admite null y no tiene valor por defecto", () => {
	const field = eventSchema().shape.plannedAt;
	const omitted = parse();
	const explicitUndefined = parse({ plannedAt: undefined });
	const explicitNull = parse({ plannedAt: null });

	expect(field).toBeDefined();
	expect(field).not.toBeInstanceOf(z.ZodDefault);
	expect(omitted.success).toBe(true);
	expect(omitted.data?.plannedAt).toBeUndefined();
	expect(explicitUndefined.success).toBe(true);
	expect(explicitUndefined.data?.plannedAt).toBeUndefined();
	expect(explicitNull.success).toBe(true);
	expect(explicitNull.data?.plannedAt).toBeNull();
	expectTypeOf<PlanuEvent["plannedAt"]>().toEqualTypeOf<
		Date | null | undefined
	>();
});

test("plannedAt acepta Date y cadenas de fecha válidas", () => {
	const date = new Date(2026, 6, 4, 19, 30);
	const fromDate = parse({ plannedAt: date });
	const fromIso = parse({ plannedAt: date.toISOString() });

	expect(fromDate.success).toBe(true);
	expect(fromDate.data?.plannedAt).toEqual(date);
	expect(fromIso.success).toBe(true);
	expect(fromIso.data?.plannedAt).toEqual(date);
});

test("plannedAt rechaza una fecha inválida", () => {
	expect(parse({ plannedAt: "not-a-date" }).success).toBe(false);
});

test("plannedDurationMin es opcional y no tiene valor por defecto en el esquema", () => {
	const field = eventSchema().shape.plannedDurationMin;
	const omitted = parse();
	const explicitUndefined = parse({ plannedDurationMin: undefined });

	expect(field).toBeDefined();
	expect(field).not.toBeInstanceOf(z.ZodDefault);
	expect(omitted.success).toBe(true);
	expect(omitted.data?.plannedDurationMin).toBeUndefined();
	expect(explicitUndefined.success).toBe(true);
	expect(explicitUndefined.data?.plannedDurationMin).toBeUndefined();
	expectTypeOf<PlanuEvent["plannedDurationMin"]>().toEqualTypeOf<
		number | undefined
	>();
});

test.each([15, 120, 1440])("plannedDurationMin acepta %j", (minutes) => {
	const result = parse({ plannedDurationMin: minutes });
	expect(result.success).toBe(true);
	expect(result.data?.plannedDurationMin).toBe(minutes);
});

test.each([
	14,
	1441,
	0,
	-15,
	90.5,
	Number.NaN,
	Number.POSITIVE_INFINITY,
	Number.NEGATIVE_INFINITY,
	"120",
	true,
])("plannedDurationMin rechaza %j", (minutes) => {
	expect(parse({ plannedDurationMin: minutes }).success).toBe(false);
});

test("eventSchema tolera plannedAt en multiDay, fuera del periodo o duración sin plan", () => {
	// Write invariants belong to writableEventSchema so legacy reads keep working.
	const onMultiDay = parse({
		kind: "multiDay",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		plannedAt: new Date(2026, 6, 8, 18, 0),
	});
	const outsidePeriod = parse({
		kind: "window",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		plannedAt: new Date(2026, 6, 20, 18, 0),
	});
	const durationOnly = parse({ plannedDurationMin: 90 });

	expect(onMultiDay.success).toBe(true);
	expect(outsidePeriod.success).toBe(true);
	expect(durationOnly.success).toBe(true);
});

// ── shifts and closedDays (HU-1042, ADR 0041) ───────────────────────────────

const sampleShift = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 0, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

type EventWithHoursData = {
	shifts?: Array<{
		startDate: Date;
		endDate: Date;
		weekdays: number[];
		opens: string;
		closes: string;
	}>;
	closedDays?: Date[];
};

test("shifts y closedDays son opcionales en el esquema y no tienen valor por defecto", () => {
	const shape = eventSchema().shape as {
		shifts?: unknown;
		closedDays?: unknown;
	};
	const omitted = parse();
	const explicitUndefined = parse({ shifts: undefined, closedDays: undefined });

	expect(shape.shifts).toBeDefined();
	expect(shape.closedDays).toBeDefined();
	expect(shape.shifts).not.toBeInstanceOf(z.ZodDefault);
	expect(shape.closedDays).not.toBeInstanceOf(z.ZodDefault);
	expect(omitted.success).toBe(true);
	expect(
		(omitted.data as EventWithHoursData | undefined)?.shifts,
	).toBeUndefined();
	expect(
		(omitted.data as EventWithHoursData | undefined)?.closedDays,
	).toBeUndefined();
	expect(explicitUndefined.success).toBe(true);
	expect(
		(explicitUndefined.data as EventWithHoursData | undefined)?.shifts,
	).toBeUndefined();
	expect(
		(explicitUndefined.data as EventWithHoursData | undefined)?.closedDays,
	).toBeUndefined();
});

test("eventSchema conserva shifts y closedDays válidos, y admite listas vacías", () => {
	const afternoon = {
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 4),
		weekdays: [0, 6],
		opens: "17:00",
		closes: "20:30",
	};
	const closed = [new Date(2027, 0, 6), new Date(2027, 0, 11)];

	const filled = parse({
		shifts: [sampleShift, afternoon],
		closedDays: closed,
	});
	const empty = parse({ shifts: [], closedDays: [] });

	expect(filled.success).toBe(true);
	expect((filled.data as EventWithHoursData | undefined)?.shifts).toEqual([
		sampleShift,
		afternoon,
	]);
	expect((filled.data as EventWithHoursData | undefined)?.closedDays).toEqual(
		closed,
	);
	expect(empty.success).toBe(true);
	expect((empty.data as EventWithHoursData | undefined)?.shifts).toEqual([]);
	expect((empty.data as EventWithHoursData | undefined)?.closedDays).toEqual(
		[],
	);
});

test("eventSchema aplica los mismos topes que firestore.rules: 10 turnos y 100 días cerrados", () => {
	const tenShifts = Array.from({ length: 10 }, () => ({ ...sampleShift }));
	const elevenShifts = Array.from({ length: 11 }, () => ({ ...sampleShift }));
	const hundredDays = Array.from(
		{ length: 100 },
		(_, index) => new Date(2027, 0, 1 + index),
	);
	const oneHundredAndOneDays = Array.from(
		{ length: 101 },
		(_, index) => new Date(2027, 0, 1 + index),
	);

	expect(parse({ shifts: tenShifts }).success).toBe(true);
	expect(parse({ shifts: elevenShifts }).success).toBe(false);
	expect(parse({ closedDays: hundredDays }).success).toBe(true);
	expect(parse({ closedDays: oneHundredAndOneDays }).success).toBe(false);
});

test.each([
	["una cadena", "10:00-14:00"],
	["un número", 42],
	["un objeto", {}],
	["null", null],
	["un elemento que no es objeto", [null]],
	["una lista mixta con un elemento inválido", [sampleShift, "corrupto"]],
	["startDate que no es Date", [{ ...sampleShift, startDate: "2027-01-04" }]],
	["endDate inválido", [{ ...sampleShift, endDate: new Date("invalid") }]],
	[
		"endDate anterior a startDate",
		[{ ...sampleShift, endDate: new Date(2027, 0, 3) }],
	],
	["weekdays vacío", [{ ...sampleShift, weekdays: [] }]],
	["weekday fuera de rango", [{ ...sampleShift, weekdays: [7] }]],
	["weekday negativo", [{ ...sampleShift, weekdays: [-1] }]],
	["weekday decimal", [{ ...sampleShift, weekdays: [1.5] }]],
	["opens sin cero inicial", [{ ...sampleShift, opens: "9:00" }]],
	["closes con hora imposible", [{ ...sampleShift, closes: "24:00" }]],
	["closes igual a opens", [{ ...sampleShift, closes: "10:00" }]],
	["closes anterior a opens", [{ ...sampleShift, closes: "09:00" }]],
])("eventSchema rechaza shifts con %s", (_label, shifts) => {
	expect(parse({ shifts }).success).toBe(false);
});

test.each([
	["una cadena", "2027-01-06"],
	["un número", 42],
	["un objeto", {}],
	["null", null],
	["una cadena dentro de la lista", ["2027-01-06"]],
	["un número dentro de la lista", [12345]],
	["null dentro de la lista", [null]],
	["una fecha inválida", [new Date("invalid")]],
	["una lista mixta con basura", [new Date(2027, 0, 6), "2027-01-07"]],
])("eventSchema rechaza closedDays con %s", (_label, closedDays) => {
	expect(parse({ closedDays }).success).toBe(false);
});
