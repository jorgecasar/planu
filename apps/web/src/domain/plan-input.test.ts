import { describe, expect, test } from "vitest";
import { z } from "zod";
import { eventSchema } from "./event.js";
import { MAX_URL_LENGTH } from "./linkify.js";
import { utf8ByteLength } from "./utf8.js";

const MODULE = "./" + "plan-input.js";

interface PlanInputModule {
	planInputSchema?: z.ZodType<unknown>;
	toPlan?: (
		input: unknown,
		context: { ownerUid: string; timeZone: string },
	) => { success: boolean; data?: unknown; error?: z.ZodError };
	EXCLUDED_PLAN_FIELDS?: readonly string[];
}

async function load(): Promise<PlanInputModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as PlanInputModule;
	} catch {
		// El módulo no existe hasta que la implementación lo construya.
		return {};
	}
}

const ownerUid = "MARKER_UID_HU1467";
const timeZone = "America/Santiago";
const contexto = { ownerUid, timeZone };

/** Cuerpo más largo que cabe en una URL del tope del dominio. */
const MAX_URL_BODY = MAX_URL_LENGTH - "https://example.com/".length;

function objetoDe(resultado: {
	success: boolean;
	data?: unknown;
	error?: unknown;
}): unknown {
	return resultado.data;
}

interface PlanData {
	startDate?: Date | null;
	endDate?: Date | null;
	allDay?: boolean;
	plannedAt?: Date | null | undefined;
	plannedDurationMin?: number;
	kind?: "multiDay" | "window";
	userId?: string;
	timeZone?: string;
	isPublic?: boolean;
	memberIds?: unknown[];
	roles?: unknown;
	description?: string;
	location?: string;
	tags?: unknown[];
	infoUrl?: string;
	title?: string;
}

describe("planInputSchema", () => {
	test("exporta planInputSchema, toPlan y EXCLUDED_PLAN_FIELDS", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		expect(modulo.toPlan).toBeDefined();
		expect(modulo.EXCLUDED_PLAN_FIELDS).toBeDefined();
	});

	test("el título es obligatorio y mide de 3 a 200 caracteres", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) => schema.safeParse({ title: valor });

		expect(parse("Concierto de verano").success).toBe(true);
		expect(parse("a".repeat(3)).success).toBe(true);
		expect(parse("a".repeat(200)).success).toBe(true);
		expect(parse(undefined).success).toBe(false);
		expect(parse(null).success).toBe(false);
		expect(parse("ab").success).toBe(false);
		expect(parse("a".repeat(201)).success).toBe(false);
		expect(parse(42).success).toBe(false);
		expect(parse(true).success).toBe(false);
	});

	test("el JSON schema publicado declara minLength/maxLength del título y que es obligatorio", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const publicado: unknown = z.toJSONSchema(schema);
		const props = (publicado as { properties: Record<string, unknown> })
			.properties;
		const titulo = props["title"] as {
			minLength?: number;
			maxLength?: number;
			type?: unknown;
		};
		expect(titulo.minLength).toBe(3);
		expect(titulo.maxLength).toBe(200);
		expect(titulo.type).toBe("string");
		const obligatorio = (publicado as { required?: unknown[] }).required ?? [];
		expect(obligatorio).toContain("title");
		expect(obligatorio).not.toContain("description");
		expect(obligatorio).not.toContain("location");
		expect(obligatorio).not.toContain("tags");
		expect(obligatorio).not.toContain("kind");
		expect(obligatorio).not.toContain("plannedAt");
		expect(obligatorio).not.toContain("plannedDurationMin");
		expect(obligatorio).not.toContain("infoUrl");
	});

	test("description es opcional, por defecto vacía, tope de 5000 bytes UTF-8", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", description: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse("").success).toBe(true);
		expect(parse("a".repeat(5000)).success).toBe(true);
		expect(parse("a".repeat(5001)).success).toBe(false);
		const multibyte = "é".repeat(2500);
		expect(utf8ByteLength(multibyte)).toBe(5000);
		expect(parse(multibyte).success).toBe(true);
		expect(parse(`${multibyte}é`).success).toBe(false);
		if (parse("").success) {
			expect((objetoDe(parse("")) as PlanData).description).toBe("");
		}
	});

	test("location es opcional, por defecto vacía, tope de 200 caracteres", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", location: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse("").success).toBe(true);
		expect(parse("a".repeat(200)).success).toBe(true);
		expect(parse("a".repeat(201)).success).toBe(false);
		if (parse("").success) {
			expect((objetoDe(parse("")) as PlanData).location).toBe("");
		}
	});

	test("tags es opcional, por defecto vacía, máximo 20 etiquetas de 50 caracteres", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", tags: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse([]).success).toBe(true);
		const veinte = Array.from({ length: 20 }, (_, i) => `etiqueta ${i}`);
		expect(parse(veinte).success).toBe(true);
		const veintiuna = Array.from({ length: 21 }, (_, i) => `etiqueta ${i}`);
		expect(parse(veintiuna).success).toBe(false);
		const larga = ["a".repeat(51)];
		expect(parse(larga).success).toBe(false);
		if (parse([]).success) {
			expect((objetoDe(parse([])) as PlanData).tags).toEqual([]);
		}
	});

	test("kind es opcional y solo admite multiDay o window", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", kind: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse("multiDay").success).toBe(true);
		expect(parse("window").success).toBe(true);
		expect(parse("single").success).toBe(false);
		expect(parse("").success).toBe(false);
		expect(parse("MULTIDAY").success).toBe(false);
		expect(parse(42).success).toBe(false);
	});

	test("plannedAt es opcional y tiene forma de YYYY-MM-DD", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", plannedAt: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse("2026-07-08").success).toBe(true);
		expect(parse("not-a-date").success).toBe(false);
		expect(parse("2026-13-01").success).toBe(false);
		expect(parse("08-07-2026").success).toBe(false);
		expect(parse(42).success).toBe(false);
	});

	test("plannedDurationMin es opcional, entero de 15 a 1440", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({
				title: "Concierto",
				plannedDurationMin: valor,
			});

		expect(parse(undefined).success).toBe(true);
		expect(parse(15).success).toBe(true);
		expect(parse(120).success).toBe(true);
		expect(parse(1440).success).toBe(true);
		expect(parse(14).success).toBe(false);
		expect(parse(1441).success).toBe(false);
		expect(parse(0).success).toBe(false);
		expect(parse(90.5).success).toBe(false);
		expect(parse("120").success).toBe(false);
		expect(parse(true).success).toBe(false);
	});

	test("infoUrl usa la regla del dominio: http(s), sin tope excedido", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const parse = (valor: unknown) =>
			schema.safeParse({ title: "Concierto", infoUrl: valor });

		expect(parse(undefined).success).toBe(true);
		expect(parse("").success).toBe(true);
		expect(parse("https://example.com").success).toBe(true);
		expect(parse("http://example.com/a?b=1").success).toBe(true);
		expect(parse("  https://example.com/  ").success).toBe(true);
		if (parse("  https://example.com/  ").success) {
			expect(
				(objetoDe(parse("  https://example.com/  ")) as PlanData).infoUrl,
			).toBe("https://example.com/");
		}
		expect(parse("javascript:alert(1)").success).toBe(false);
		expect(parse("data:text/html,<script>").success).toBe(false);
		expect(parse("ftp://example.com").success).toBe(false);
		expect(parse("example.com").success).toBe(false);
		expect(parse(42).success).toBe(false);

		const largo = `https://example.com/${"a".repeat(MAX_URL_BODY)}`;
		expect(largo).toHaveLength(MAX_URL_LENGTH);
		expect(parse(largo).success).toBe(true);
		expect(`${largo}x`).toHaveLength(MAX_URL_LENGTH + 1);
		expect(parse(`${largo}x`).success).toBe(false);
	});

	test("una hora exige su propia fecha", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;

		expect(
			schema.safeParse({ title: "Concierto", startTime: "21:00" }).success,
		).toBe(false);
		expect(
			schema.safeParse({ title: "Concierto", endTime: "22:00" }).success,
		).toBe(false);
		expect(
			schema.safeParse({
				title: "Concierto",
				startDate: "2026-07-04",
				startTime: "21:00",
			}).success,
		).toBe(true);
		expect(
			schema.safeParse({
				title: "Concierto",
				endDate: "2026-07-06",
				endTime: "22:00",
			}).success,
		).toBe(true);
	});

	test("con ambas fechas se dan ambas horas o ninguna", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;
		const base = {
			title: "Concierto",
			startDate: "2026-07-04",
			endDate: "2026-07-06",
		};

		expect(schema.safeParse(base).success).toBe(true);
		expect(
			schema.safeParse({ ...base, startTime: "21:00", endTime: "22:00" })
				.success,
		).toBe(true);
		expect(schema.safeParse({ ...base, startTime: "21:00" }).success).toBe(
			false,
		);
		expect(schema.safeParse({ ...base, endTime: "22:00" }).success).toBe(false);
	});

	test("un inicio sin fin y un fin sin inicio se aceptan a nivel de esquema", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;

		expect(
			schema.safeParse({
				title: "Concierto",
				startDate: "2026-07-04",
				startTime: "21:00",
			}).success,
		).toBe(true);
		expect(
			schema.safeParse({ title: "Concierto", endDate: "2026-07-06" }).success,
		).toBe(true);
		expect(
			schema.safeParse({ title: "Concierto", startDate: "2026-07-04" }).success,
		).toBe(true);
		expect(schema.safeParse({ title: "Concierto" }).success).toBe(true);
	});

	test("las cadenas en blanco de fecha, hora y plannedAt cuentan como ausentes", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		const schema = modulo.planInputSchema;
		if (!schema) return;

		expect(
			schema.safeParse({
				title: "Concierto",
				startDate: "",
				startTime: "",
				endDate: "",
				endTime: "",
				plannedAt: "",
			}).success,
		).toBe(true);
	});
});

describe("toPlan", () => {
	test("devuelve la misma forma que zod safeParse", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;

		const ok = toPlan({ title: "Concierto" }, contexto);
		expect(Object.keys(ok).sort()).toEqual(["data", "success"]);
		expect(ok.success).toBe(true);

		const mal = toPlan({ title: "ab" }, contexto);
		expect(Object.keys(mal).sort()).toEqual(["error", "success"]);
		expect(mal.success).toBe(false);
		expect(mal.error).toBeInstanceOf(z.ZodError);
	});

	test("sin fechas nace un plan sin fecha", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan({ title: "Concierto" }, contexto);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.startDate).toBeNull();
		expect(data.endDate).toBeNull();
		expect(data.allDay).toBe(true);
	});

	test("sin horas nace un plan de todo el día", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan(
			{ title: "Concierto", startDate: "2026-07-04", endDate: "2026-07-06" },
			contexto,
		);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.allDay).toBe(true);
		expect(data.startDate).toEqual(new Date(2026, 6, 4));
		expect(data.endDate).toEqual(new Date(2026, 6, 6));
	});

	test("un inicio sin fin recibe el mismo fin que la aplicación, incluido un inicio con hora", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;

		const todoElDia = toPlan(
			{ title: "Concierto", startDate: "2026-07-04" },
			contexto,
		);
		expect(todoElDia.success).toBe(true);
		const dia = objetoDe(todoElDia) as PlanData;
		expect(dia.startDate).toEqual(new Date(2026, 6, 4));
		expect(dia.endDate).toEqual(new Date(2026, 6, 4));
		expect(dia.allDay).toBe(true);

		const conHora = toPlan(
			{ title: "Concierto", startDate: "2026-07-04", startTime: "21:00" },
			contexto,
		);
		expect(conHora.success).toBe(true);
		const hora = objetoDe(conHora) as PlanData;
		expect(hora.startDate).toEqual(new Date(2026, 6, 4, 21, 0));
		expect(hora.endDate).toEqual(new Date(2026, 6, 4, 22, 0));
		expect(hora.allDay).toBe(false);
	});

	test("un fin sin inicio se acepta como fecha límite", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan(
			{ title: "Concierto", endDate: "2026-07-06" },
			contexto,
		);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.startDate).toBeNull();
		expect(data.endDate).toEqual(new Date(2026, 6, 6));
		expect(data.allDay).toBe(true);
	});

	test("plannedAt se convierte en fecha local del día elegido", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan(
			{
				title: "Concierto",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				plannedAt: "2026-07-08",
			},
			contexto,
		);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.plannedAt).toEqual(new Date(2026, 6, 8));
	});

	test("plannedAt en blanco cuenta como ausente", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan({ title: "Concierto", plannedAt: "" }, contexto);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.plannedAt).toBeUndefined();
	});

	test("las reglas de ventana vienen de writableEventSchema", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;

		const dentro = toPlan(
			{
				title: "Concierto",
				kind: "window",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				plannedAt: "2026-07-08",
			},
			contexto,
		);
		expect(dentro.success).toBe(true);

		const fuera = toPlan(
			{
				title: "Concierto",
				kind: "window",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				plannedAt: "2026-07-20",
			},
			contexto,
		);
		expect(fuera.success).toBe(false);
		const errorFuera = (fuera as { error?: z.ZodError }).error;
		expect(errorFuera?.issues[0]?.path).toEqual(["plannedAt"]);

		const multiDiaConDia = toPlan(
			{
				title: "Concierto",
				kind: "multiDay",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				plannedAt: "2026-07-08",
			},
			contexto,
		);
		expect(multiDiaConDia.success).toBe(false);
		expect(
			(multiDiaConDia as { error?: z.ZodError }).error?.issues[0]?.path,
		).toEqual(["plannedAt"]);

		const multiDiaSinDia = toPlan(
			{
				title: "Concierto",
				kind: "multiDay",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
			},
			contexto,
		);
		expect(multiDiaSinDia.success).toBe(true);
	});

	test("el resultado lleva userId y timeZone del contexto", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan({ title: "Concierto" }, contexto);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.userId).toBe(ownerUid);
		expect(data.timeZone).toBe(timeZone);
	});

	test("el resultado nunca es público y nunca trae memberIds ni roles de la entrada", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan(
			{
				title: "Concierto",
				isPublic: true,
				memberIds: ["MARKER_INVITADO_HU1467"],
				roles: { MARKER_INVITADO_HU1467: "editor" },
			},
			contexto,
		);
		expect(resultado.success).toBe(true);
		const data = objetoDe(resultado) as PlanData;
		expect(data.isPublic).toBe(false);
		expect(data.memberIds).toEqual([]);
		expect(data.roles).toEqual({});
	});

	test("entrada invalida devuelve error sin escribir", async () => {
		const modulo = await load();
		expect(modulo.toPlan).toBeDefined();
		const toPlan = modulo.toPlan;
		if (!toPlan) return;
		const resultado = toPlan({ title: "ab" }, contexto);
		expect(resultado.success).toBe(false);
		expect(resultado.error).toBeInstanceOf(z.ZodError);
		const fechaMala = toPlan(
			{ title: "Concierto", startDate: "15-01-2027" },
			contexto,
		);
		expect(fechaMala.success).toBe(false);
		expect(fechaMala.error).toBeInstanceOf(z.ZodError);
	});
});

describe("EXCLUDED_PLAN_FIELDS", () => {
	test("contiene todas las claves del modelo que el agente no puede fijar", async () => {
		const modulo = await load();
		expect(modulo.EXCLUDED_PLAN_FIELDS).toBeDefined();
		if (!modulo.EXCLUDED_PLAN_FIELDS) return;

		const esperadas = [
			"id",
			"imageUrl",
			"coverFocus",
			"userId",
			"updatedBy",
			"memberIds",
			"roles",
			"createdAt",
			"timeZone",
			"isPublic",
			"shifts",
			"closedDays",
		];
		for (const clave of esperadas) {
			expect(modulo.EXCLUDED_PLAN_FIELDS).toContain(clave);
		}
		expect(modulo.EXCLUDED_PLAN_FIELDS).toHaveLength(esperadas.length);
	});

	test("cada clave de eventSchema está aceptada o excluida, nunca ambas", async () => {
		const modulo = await load();
		expect(modulo.planInputSchema).toBeDefined();
		expect(modulo.EXCLUDED_PLAN_FIELDS).toBeDefined();
		if (!modulo.planInputSchema || !modulo.EXCLUDED_PLAN_FIELDS) return;

		const formaDominio = eventSchema().shape;
		const clavesDominio = Object.keys(formaDominio);
		const schemaObjeto = modulo.planInputSchema as unknown as {
			shape: Record<string, unknown>;
		};
		const clavesEntrada = Object.keys(schemaObjeto.shape);
		const aceptadas = clavesEntrada.filter((clave) => clave in formaDominio);
		// `allDay` se deriva de los campos de fecha y hora del formulario.
		const aceptadasConDerivada = [...aceptadas, "allDay"];

		for (const clave of clavesDominio) {
			const aceptada = aceptadasConDerivada.includes(clave);
			const excluida = modulo.EXCLUDED_PLAN_FIELDS.includes(clave);
			expect(
				aceptada || excluida,
				`la clave "${clave}" no está ni aceptada ni excluida`,
			).toBe(true);
			expect(
				aceptada && excluida,
				`la clave "${clave}" está a la vez aceptada y excluida`,
			).toBe(false);
		}
	});
});
