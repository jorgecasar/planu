import { expect, test } from "vitest";
import {
	dateRules,
	extractionPrompt,
	fileToBase64,
	type GenerateContent,
	GenerationError,
	generateEventFromImage,
	INFO_URL_RULE,
	parseGeneratedEvent,
	RESPONSE_JSON_SCHEMA,
} from "./generate-event.js";

const image = () =>
	new File([new Uint8Array([1, 2, 3])], "cartel.png", { type: "image/png" });

test("interpreta una respuesta completa", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Feria del libro",
			description: "Puestos y firmas",
			location: "Parque del Retiro",
			startDate: "2026-06-01T10:00:00Z",
			endDate: "2026-06-15T20:00:00Z",
		}),
	);

	expect(result.title).toBe("Feria del libro");
	// "Z" is read as the user's own clock, not as UTC (see the next test).
	expect(result.startDate?.getHours()).toBe(10);
	expect(result.endDate?.getHours()).toBe(20);
});

test("una hora con Z o con desfase se lee como hora local, no como UTC", () => {
	for (const raw of [
		"2027-01-08T20:30:00Z",
		"2027-01-08T20:30",
		"2027-01-08T20:30:00+01:00",
		"2027-01-08T20:30:00.000-05:00",
	]) {
		const result = parseGeneratedEvent(
			JSON.stringify({ title: "Concierto", startDate: raw }),
		);
		expect(result.startDate?.getHours(), raw).toBe(20);
		expect(result.startDate?.getMinutes(), raw).toBe(30);
		expect(result.allDay, raw).toBe(false);
	}
});

test("las reglas de fecha incluyen la zona horaria y prohíben la Z", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toContain("Europe/Madrid");
	expect(rules).toMatch(/never add "Z"/);
});

test("las etiquetas vienen con el evento: normalizadas, sin repetir y máximo tres", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			tags: [" Música ", "música", "concierto", "madrid", "extra", 7],
		}),
	);
	expect(result.tags).toEqual(["música", "concierto", "madrid"]);
	expect(parseGeneratedEvent('{"title":"x"}').tags).toEqual([]);
	expect(parseGeneratedEvent('{"title":"x","tags":"no"}').tags).toEqual([]);
});

test("las fechas vacías o inválidas quedan en null y no rompen", () => {
	// Gemini Nano is small and frequently returns garbage in this field.
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			startDate: "",
			endDate: "el próximo jueves",
		}),
	);

	expect(result.startDate).toBeNull();
	expect(result.endDate).toBeNull();
});

test("una fecha de sólo día se queda en ese día, no en el anterior", () => {
	// `new Date("2026-06-20")` is midnight UTC: west of Greenwich — and the
	// suite runs in America/Santiago — that is the 19th.
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Feria", startDate: "2026-06-20" }),
	);

	expect(result.startDate?.getFullYear()).toBe(2026);
	expect(result.startDate?.getMonth()).toBe(5);
	expect(result.startDate?.getDate()).toBe(20);
});

test("una fecha con hora se respeta tal cual", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Cena", startDate: "2026-06-20T21:00" }),
	);

	expect(result.startDate?.getDate()).toBe(20);
	expect(result.startDate?.getHours()).toBe(21);
});

// ── Only a start: completed in code (HU-786) ────────────────────────────────

test("con solo una fecha de inicio, el fin es ese mismo día", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Feria", startDate: "2026-06-20" }),
	);

	expect(result.endDate).toEqual(new Date(2026, 5, 20));
	expect(result.allDay).toBe(true);
});

test("con solo un inicio con hora, el fin es una hora después", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Cena",
			startDate: "2026-06-20T21:00",
			endDate: "",
		}),
	);

	expect(result.endDate).toEqual(new Date(2026, 5, 20, 22, 0));
	expect(result.allDay).toBe(false);
});

test("un fin ilegible cuenta como ausente y también se completa", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Cena",
			startDate: "2026-06-20T23:30",
			endDate: "el sábado",
		}),
	);

	expect(result.endDate).toEqual(new Date(2026, 5, 21, 0, 30));
});

test("solo fin, o inicio y fin, llegan tal cual", () => {
	const plazo = parseGeneratedEvent(
		JSON.stringify({ title: "Plazo", endDate: "2026-06-30" }),
	);
	expect(plazo.startDate).toBeNull();
	expect(plazo.endDate).toEqual(new Date(2026, 5, 30));

	const feria = parseGeneratedEvent(
		JSON.stringify({
			title: "Feria",
			startDate: "2026-06-20",
			endDate: "2026-06-22",
		}),
	);
	expect(feria.endDate).toEqual(new Date(2026, 5, 22));
});

// ── allDay: the hour the AI already extracted and the editor was losing ─────

test("una fecha con hora pone allDay en false", () => {
	// Without this, the editor showed empty time fields even when `startDate`
	// carried a real hour — decision 4 of the spec: it's the flag, not the
	// data itself, that decides whether they're shown — so the AI's
	// extraction lost it the instant it had gotten it.
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Cena", startDate: "2026-06-20T21:00" }),
	);

	expect(result.allDay).toBe(false);
});

test("una fecha de sólo día deja allDay en true", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Feria", startDate: "2026-06-20" }),
	);

	expect(result.allDay).toBe(true);
});

test("sin ninguna fecha, allDay se queda en true", () => {
	const result = parseGeneratedEvent(JSON.stringify({ title: "Concierto" }));

	expect(result.allDay).toBe(true);
});

test("con inicio de sólo día y fin con hora, basta que uno de los dos la tenga", () => {
	// Not common, but the model isn't always consistent between the two
	// fields: if either one carries an hour, the event is timed.
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Congreso",
			startDate: "2026-06-20",
			endDate: "2026-06-22T18:00",
		}),
	);

	expect(result.allDay).toBe(false);
});

test("una fecha de sólo día a medianoche no se confunde con una cita a medianoche", () => {
	// The reason allDay is computed at parse time instead of guessed
	// afterward from the resulting Date's own components: a date-only ISO
	// string and one with an explicit 00:00 time produce the same local
	// instant, but mean different things.
	const soloDia = parseGeneratedEvent(
		JSON.stringify({ title: "Feria", startDate: "2026-06-20" }),
	);
	const conHoraCero = parseGeneratedEvent(
		JSON.stringify({
			title: "Entrega a medianoche",
			startDate: "2026-06-20T00:00",
		}),
	);

	expect(soloDia.allDay).toBe(true);
	expect(conHoraCero.allDay).toBe(false);
});

test("lo que no es ISO se descarta en vez de adivinarse", () => {
	// What matters is not that they are null, but **why**: `new Date("June 20")`
	// returns the year 2001, and a date like that gets saved with a mistake
	// nobody notices. Empty is better than wrong.
	for (const raw of ["June 20", "20 de junio", "20/06/2026", "20-06-2026"]) {
		const result = parseGeneratedEvent(
			JSON.stringify({ title: "x", startDate: raw }),
		);
		expect(result.startDate, raw).toBeNull();
	}
});

test("un día que no existe no desborda al mes siguiente", () => {
	// `new Date(2026, 5, 32)` is 2 July, with no warning.
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "x", startDate: "2026-06-32" }),
	);

	expect(result.startDate).toBeNull();
});

test("los campos de texto ausentes quedan vacíos, no undefined", () => {
	const result = parseGeneratedEvent(JSON.stringify({ title: "Concierto" }));

	expect(result.description).toBe("");
	expect(result.location).toBe("");
});

test("una respuesta que no es JSON se rechaza con un error propio", () => {
	expect(() => parseGeneratedEvent("Claro, aquí tienes:")).toThrow(
		GenerationError,
	);
});

test("una respuesta sin título se rechaza", () => {
	// With no title there is no event to save: the schema requires it.
	expect(() =>
		parseGeneratedEvent(JSON.stringify({ description: "x" })),
	).toThrow(GenerationError);
	expect(() => parseGeneratedEvent(JSON.stringify({ title: "   " }))).toThrow(
		GenerationError,
	);
});

test("un JSON que no es objeto se rechaza", () => {
	expect(() => parseGeneratedEvent("[1,2,3]")).toThrow(GenerationError);
	expect(() => parseGeneratedEvent("42")).toThrow(GenerationError);
});

test("codifica la imagen en base64", async () => {
	// Bytes 0x01 0x02 0x03 are "AQID": comparing against btoa("") would let
	// the test pass even if the function returned an empty string.
	expect(await fileToBase64(image())).toBe("AQID");
});

test("envía el prompt y la imagen en línea", async () => {
	let enviado: unknown[] = [];
	const generate: GenerateContent = async (parts) => {
		enviado = parts;
		return JSON.stringify({ title: "Feria" });
	};

	const result = await generateEventFromImage(
		generate,
		image(),
		new Date(2026, 7, 17),
	);

	expect(result.title).toBe("Feria");
	expect(enviado).toHaveLength(2);
	expect(enviado[0]).toMatchObject({
		text: expect.stringContaining("event planner"),
	});
	// The image has the same date problem as pasted text: without knowing
	// what day it is today, a poster that says "20 June" has no year.
	expect(enviado[0]).toMatchObject({
		text: expect.stringContaining("2026-08-17"),
	});
	expect(enviado[1]).toMatchObject({
		inlineData: { mimeType: "image/png", data: "AQID" },
	});
});

test("propaga el fallo del modelo en vez de tragárselo", async () => {
	const generate: GenerateContent = async () => {
		throw new Error("network");
	};

	await expect(generateEventFromImage(generate, image())).rejects.toThrow(
		"network",
	);
});

test("acepta JSON envuelto en un bloque de código", () => {
	// Small models add it even when the output is constrained.
	const conValla = '```json\n{"title":"Feria del libro"}\n```';
	expect(parseGeneratedEvent(conValla).title).toBe("Feria del libro");

	const sinEtiqueta = '```\n{"title":"Concierto"}\n```';
	expect(parseGeneratedEvent(sinEtiqueta).title).toBe("Concierto");
});

test("el esquema para la IA del navegador exige los campos con contenido", () => {
	expect(RESPONSE_JSON_SCHEMA.required).toContain("title");
	expect(Object.keys(RESPONSE_JSON_SCHEMA.properties).sort()).toEqual([
		"closedDays",
		"description",
		"endDate",
		"infoUrl",
		"kind",
		"location",
		"shifts",
		"startDate",
		"tags",
		"title",
	]);
});

test("un año de dos cifras es ese año, no el del siglo XX", () => {
	// `new Date(26, 5, 20)` is 1926, and the overflow check considers it
	// valid because the month and day match.
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "x", startDate: "0026-06-20" }),
	);

	expect(result.startDate?.getFullYear()).toBe(26);
});

test("el modelo no puede colar campos que no se le han pedido", () => {
	// What keeps prompt injection from scaling: the object is
	// **rebuilt** with seven keys, not filtered. `tags` is one of them since the
	// event and its tags share a request, but only as normalised text, three at
	// most, shown in the editor for the user to review. If someone swapped this for
	// a spread, `imageUrl` would be a beacon and `memberIds` a self-invite.
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Cena",
			imageUrl: "https://evil.example/beacon.png",
			userId: "otro",
			memberIds: ["otro"],
			tags: ["colada"],
			roles: { otro: "editor" },
		}),
	) as unknown as Record<string, unknown>;

	expect(Object.keys(result).sort()).toEqual([
		"allDay",
		"description",
		"endDate",
		"location",
		"startDate",
		"tags",
		"title",
	]);
});

test("la imagen se reduce antes de enviarla a la IA", async () => {
	const canvas = document.createElement("canvas");
	canvas.width = 3000;
	canvas.height = 2000;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no 2d context");
	for (let x = 0; x < 3000; x += 8) {
		context.fillStyle = `hsl(${(x * 7) % 360} 80% 50%)`;
		context.fillRect(x, 0, 8, 2000);
	}
	const blob = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("no blob"))),
			"image/png",
		),
	);
	const big = new File([blob], "cartel.png", { type: "image/png" });

	let sent: unknown[] = [];
	const generate: GenerateContent = async (parts) => {
		sent = parts;
		return JSON.stringify({ title: "Cartel" });
	};
	await generateEventFromImage(generate, big);

	const part = sent[1] as { inlineData: { mimeType: string; data: string } };
	expect(["image/webp", "image/jpeg"]).toContain(part.inlineData.mimeType);
	// base64 is ~4/3 of the bytes: the reduced image is far smaller.
	expect(part.inlineData.data.length * 0.75).toBeLessThan(big.size);
});

test("las reglas de fecha: una sola fecha es un evento de un día y el fin copia el inicio", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toContain("A single date without a time is a one-day event");
	expect(rules).toContain("endDate equal to startDate");
	expect(rules).toMatch(/copy the same value/i);
	// With a time the end is an hour later, never the same instant.
	expect(rules).toMatch(/plus one hour/i);
});

test("las reglas de fecha: con varias fechas el inicio es la primera y el fin la última", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toMatch(/several dates/i);
	expect(rules).toMatch(/earliest.*start/i);
	expect(rules).toMatch(/latest.*end/i);
	// A range written as "12 al 14" and a list "12, 13 y 14" are the same case.
	expect(rules).toContain("del 12 al 14");
	expect(rules).toContain("12, 13 y 14");
});

test("las reglas de fecha: dos fechas juntas sin separador son inicio y fin del mismo periodo", () => {
	const rules = dateRules(new Date(2026, 11, 20), "Europe/Madrid");
	expect(rules).toMatch(/no dash/i);
	expect(rules).toContain("20 NOV");
	expect(rules).toMatch(/never keep only the first/i);
});

test("las reglas de fecha: el fin sólo se deja vacío si el texto lo deja abierto", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toMatch(/Leave the end empty ONLY/);
	expect(rules).toContain("a partir del");
});

test("las reglas de fecha: copiar el inicio en el fin no cuenta como inventar", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toContain("Copying the start into the end is allowed");
});

test("con hora y sin hora de fin, el evento dura al menos una hora", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Cumple de Javi",
			description: "",
			location: "",
			startDate: "2027-12-17T17:00",
			endDate: "2027-12-17T17:00",
		}),
	);

	expect(draft.startDate).toEqual(new Date(2027, 11, 17, 17, 0));
	expect(draft.endDate).toEqual(new Date(2027, 11, 17, 18, 0));
	expect(draft.allDay).toBe(false);
});

test("las reglas de fecha: un rango sin año que cruza fin de año termina el año siguiente", () => {
	const rules = dateRules(new Date(2026, 10, 19), "Europe/Madrid");
	expect(rules).toMatch(/end is earlier in the calendar than the start/i);
	expect(rules).toContain("20 NOV");
	expect(rules).toContain("06 ENE");
});

test("un fin anterior al inicio, sin año en el cartel, pasa al año siguiente", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Circo Price en Navidad",
			description: "",
			location: "",
			startDate: "2026-11-20",
			endDate: "2026-01-06",
		}),
	);

	expect(draft.startDate).toEqual(new Date(2026, 10, 20));
	expect(draft.endDate).toEqual(new Date(2027, 0, 6));
});

test("un fin del mismo día con hora anterior no cambia de año: solo cuenta el día", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			description: "",
			location: "",
			startDate: "2026-11-20T21:00",
			endDate: "2026-11-20T10:00",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2026, 10, 20, 10, 0));
});

test("un 29 de febrero que no existe el año siguiente no se desplaza a marzo", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Festival",
			description: "",
			location: "",
			startDate: "2028-12-20",
			endDate: "2028-02-29",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2028, 1, 29));
});

test("un fin del mismo día sin hora no cambia de año", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			description: "",
			location: "",
			startDate: "2026-11-20T21:00",
			endDate: "2026-11-20",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2026, 10, 20));
});

test("un fin de otro año anterior al inicio no se toca, aunque un año más lo arreglase", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			description: "",
			location: "",
			startDate: "2026-11-20",
			endDate: "2025-12-31",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2025, 11, 31));
});

test("un fin anterior al inicio que no se arregla con un año más se deja como está", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			description: "",
			location: "",
			startDate: "2026-11-20",
			endDate: "2024-01-06",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2024, 0, 6));
});

test("sin hora, el fin igual al inicio sigue siendo un evento de un día", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Concierto",
			description: "",
			location: "",
			startDate: "2027-07-07",
			endDate: "2027-07-07",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2027, 6, 7));
	expect(draft.allDay).toBe(true);
});

test("un fin con hora distinta del inicio se respeta tal cual", () => {
	const draft = parseGeneratedEvent(
		JSON.stringify({
			title: "Cena",
			description: "",
			location: "",
			startDate: "2027-12-17T21:00",
			endDate: "2027-12-17T23:30",
		}),
	);

	expect(draft.endDate).toEqual(new Date(2027, 11, 17, 23, 30));
});

test("el enlace del cartel llega como infoUrl (GH-785)", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({ title: "Feria", infoUrl: " https://feria.example/info " }),
	);

	expect(result.infoUrl).toBe("https://feria.example/info");
});

test("sin enlace, o con uno que no es http(s), no hay infoUrl", () => {
	for (const infoUrl of [
		undefined,
		"",
		"javascript:alert(1)",
		"feria.example",
		7,
	]) {
		const result = parseGeneratedEvent(
			JSON.stringify({ title: "Feria", infoUrl }),
		);
		expect(result).not.toHaveProperty("infoUrl");
	}
});

test("el esquema y el prompt piden el enlace sólo si la fuente lo trae", () => {
	expect(RESPONSE_JSON_SCHEMA.properties).toHaveProperty("infoUrl");
	expect(INFO_URL_RULE).toMatch(/never invent/i);
	expect(extractionPrompt(new Date(2026, 0, 1))).toContain(INFO_URL_RULE);
});

test("las reglas de fecha: un periodo sin año cuyo fin no ha pasado está en curso: conserva el inicio pasado y no se lleva al año siguiente, aunque cruce el cambio de año", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	// Hoy es 14 de diciembre de 2026: "20 NOV - 06 ENE" está en curso porque
	// el fin (6 de enero) aún no ha pasado; el inicio pasado se conserva en su
	// año y no se lleva al siguiente, aunque el rango cruce el cambio de año.
	expect(rules).toMatch(/period without a year/i);
	expect(rules).toMatch(/end has not passed|not yet passed/i);
	expect(rules).toMatch(/ongoing/i);
	expect(rules).toMatch(/keep the start/i);
	expect(rules).toMatch(/past year/i);
	expect(rules).toMatch(
		/do not carry it to the next year|not carried to the next year/i,
	);
	expect(rules).toMatch(/crosses New Year|crossing New Year/i);
	expect(rules).toContain("20 NOV");
	expect(rules).toContain("06 ENE");
});

test("las reglas de fecha: con varios turnos el inicio es la primera apertura del primer dia y el fin el cierre del ultimo turno del ultimo dia", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toMatch(/several shifts|varios turnos/i);
	expect(rules).toMatch(
		/first opening of the first day|primera apertura del primer día/i,
	);
	expect(rules).toMatch(
		/closing of the last shift of the last day|cierre del último turno del último día/i,
	);
	expect(rules).toMatch(
		/each day keeps its own opening and closing|cada día conserva su apertura y su cierre/i,
	);
});

test("las reglas de fecha: la descripcion conserva cada horario con sus dias y los dias cerrados", () => {
	const rules = dateRules(new Date(2026, 11, 14), "Europe/Madrid");
	expect(rules).toMatch(/each schedule|cada horario/i);
	expect(rules).toMatch(/with its days|con sus días/i);
	expect(rules).toMatch(/closed days|días cerrados/i);
	expect(rules).toMatch(/not folded into startDate or endDate/i);
});

// ── Event kind (HU-923) ─────────────────────────────────────────────────────

const MULTI_DAY_EXAMPLE =
	/festival|conference|congress|congreso|camp|trip|viaje|retreat|tour|workshop|taller|course|curso|hackathon|summit|jornadas|championship|tournament|torneo|seminar|seminario|bootcamp|convention|convención/i;

const WINDOW_EXAMPLE =
	/circus|circo|exhibition|exhibit|exposición|expo|fair|feria|market|mercado|museum|museo|theatre|theater|teatro|show|espectáculo|season|temporada|play|obra|cinema|cine|pop-?up|gallery|galería|park|parque|musical|opera|ópera|ballet|installation|instalación/i;

function kindLinesOf(prompt: string): string {
	return prompt
		.split("\n")
		.filter((line) => /\bkind\b|multiDay|window/i.test(line))
		.join("\n");
}

test("el esquema de respuesta declara kind como enum opcional de multiDay y window", () => {
	const properties = RESPONSE_JSON_SCHEMA.properties as Record<
		string,
		{ type?: string; enum?: readonly string[] } | undefined
	>;
	const kindSchema = properties["kind"];

	expect(RESPONSE_JSON_SCHEMA.required).not.toContain("kind");
	expect(kindSchema).toBeDefined();
	expect(kindSchema?.type).toBe("string");
	expect(kindSchema?.enum).toBeDefined();
	expect(kindSchema?.enum).toContain("multiDay");
	expect(kindSchema?.enum).toContain("window");
	for (const value of kindSchema?.enum ?? []) {
		expect(["multiDay", "window", ""]).toContain(value);
	}
});

test("el prompt de imagen explica kind con ejemplos para multiDay y window", () => {
	const lines = kindLinesOf(extractionPrompt(new Date(2026, 7, 17)));

	expect(lines).toMatch(/\bkind\b/);
	expect(lines).toContain("multiDay");
	expect(lines).toContain("window");
	expect(lines).toMatch(MULTI_DAY_EXAMPLE);
	expect(lines).toMatch(WINDOW_EXAMPLE);
});

test("generateEventFromImage conserva kind válido en varios días y lo omite en un día", async () => {
	const multiDay = await generateEventFromImage(
		async () =>
			JSON.stringify({
				title: "Circo de Navidad",
				startDate: "2026-11-20",
				endDate: "2027-01-06",
				kind: "window",
			}),
		image(),
		new Date(2026, 10, 1),
	);
	const singleDay = await generateEventFromImage(
		async () =>
			JSON.stringify({
				title: "Concierto",
				startDate: "2026-11-20",
				endDate: "2026-11-20",
				kind: "multiDay",
			}),
		image(),
		new Date(2026, 10, 1),
	);

	expect((multiDay as { kind?: unknown }).kind).toBe("window");
	expect(singleDay).not.toHaveProperty("kind");
});

// ── Opening hours: shifts and closedDays (HU-1046) ──────────────────────────

test("el esquema de respuesta declara shifts y closedDays como opcionales", () => {
	type JsonSchemaNode = {
		type?: string;
		items?: JsonSchemaNode;
		properties?: Record<string, JsonSchemaNode | undefined>;
	};
	const properties = RESPONSE_JSON_SCHEMA.properties as Record<
		string,
		JsonSchemaNode | undefined
	>;
	const shiftsSchema = properties["shifts"];
	const shiftProps = shiftsSchema?.items?.properties;
	const closedDaysSchema = properties["closedDays"];

	expect(RESPONSE_JSON_SCHEMA.required).not.toContain("shifts");
	expect(RESPONSE_JSON_SCHEMA.required).not.toContain("closedDays");
	expect(shiftsSchema?.type).toBe("array");
	expect(shiftsSchema?.items?.type).toBe("object");
	expect(shiftProps?.["startDate"]?.type).toBe("string");
	expect(shiftProps?.["endDate"]?.type).toBe("string");
	expect(shiftProps?.["weekdays"]?.type).toBe("array");
	expect(["integer", "number"]).toContain(
		shiftProps?.["weekdays"]?.items?.type,
	);
	expect(shiftProps?.["opens"]?.type).toBe("string");
	expect(shiftProps?.["closes"]?.type).toBe("string");
	expect(closedDaysSchema?.type).toBe("array");
	expect(closedDaysSchema?.items?.type).toBe("string");
});
