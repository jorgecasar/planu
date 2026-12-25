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
