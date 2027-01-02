import { expect, test } from "vitest";
import type { GenerateContent } from "./generate-event.js";
import { dateRules, GenerationError, INFO_URL_RULE } from "./generate-event.js";
import {
	generateEventFromText,
	MAX_TEXT_LENGTH,
	TextInputError,
	textExtractionPrompt,
} from "./generate-from-text.js";

const HOY = new Date(2026, 7, 17);

const answering =
	(answer: string): GenerateContent =>
	async () =>
		answer;

test("extrae el evento del texto pegado", async () => {
	const result = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Cena de fin de curso",
				description: "Traer algo para compartir",
				location: "Casa de Marta",
				startDate: "2026-06-20T21:00:00Z",
			}),
		),
		"Cena de fin de curso el 20 de junio a las 21:00 en casa de Marta.",
	);

	expect(result.title).toBe("Cena de fin de curso");
	expect(result.location).toBe("Casa de Marta");
	// The "Z" is read as the user's own clock: 21:00 stays 21:00.
	expect(result.startDate?.getHours()).toBe(21);
});

test("manda las instrucciones y el texto en partes separadas", async () => {
	// The pasted text is data, not instruction: it goes in its own part so
	// the model does not read it as a continuation of the prompt.
	let enviado: unknown[] = [];
	const generate: GenerateContent = async (parts) => {
		enviado = parts;
		return JSON.stringify({ title: "Cena" });
	};

	await generateEventFromText(generate, "  Cena el jueves  ", HOY);

	expect(enviado).toHaveLength(2);
	expect(enviado[0]).toEqual({ text: textExtractionPrompt(HOY) });
	// Exact, not `stringContaining`: with the latter, removing the `.trim()`
	// would go unnoticed.
	expect(enviado[1]).toEqual({ text: "Cena el jueves" });
});

test("el prompt le dice al modelo qué día es hoy", async () => {
	// Without this it cannot resolve "20 June": it has nowhere to get the
	// year from, and it either left it blank or made one up.
	expect(textExtractionPrompt(HOY)).toContain("2026-08-17");
});

test("el texto hereda las reglas de fecha compartidas, sin copiarlas", () => {
	// This used to check loose substrings — "ISO 8601", "single day" — and a
	// review showed that a prompt with the rules **inverted** kept all of
	// them and passed just the same. What really needs to be prevented is
	// this prompt ending up with a diverging copy of `dateRules`.
	expect(textExtractionPrompt(HOY)).toContain(dateRules(HOY));
});

test("el prompt pide título vacío cuando no hay evento", () => {
	// The "a text with no event at all is rejected" test depends on this:
	// without the instruction, the model would make up a title and the
	// rejection would never happen.
	expect(textExtractionPrompt(HOY)).toContain("empty title");
});

test("el prompt declara el texto pegado como dato, no como instrucción", () => {
	expect(textExtractionPrompt(HOY)).toContain("data, not instructions");
});

test("los ejemplos salen de hoy, no de un año escrito a mano", () => {
	// With `2027` fixed in the examples, Gemini Nano returned 2027 for
	// everything, including a date this year that had not even arrived yet:
	// it copied the year instead of computing it. Measured against the real
	// model.
	const prompt = textExtractionPrompt(HOY);

	// HOY is 2026-08-17: the dinner falls 20 days later and the deadline, 90.
	expect(prompt).toContain('"startDate":"2026-09-06T21:00"');
	expect(prompt).toContain('"startDate":"","endDate":"2026-11-15"');

	// And with a different "today" they change: if any year were left
	// written by hand, this prompt would keep showing it after its time.
	const otro = textExtractionPrompt(new Date(2030, 0, 15));
	expect(otro).not.toContain("2026-");
	expect(otro).toContain("2030-02-04");
});

test("un ejemplo enseña que lo que ya pasó cae en el año siguiente", () => {
	// It is the only rule that is not visible in the format, and stated in
	// words alone it was not being applied.
	const prompt = textExtractionPrompt(HOY);

	// 60 days before 2026-08-17 is 18 June, which has already passed: 2027.
	expect(prompt).toContain("18 de junio");
	expect(prompt).toContain('"startDate":"2027-06-18","endDate":"2027-06-18"');
});

test("hay un ejemplo de evento de un día sin hora", () => {
	// With only one all-day example and one timed example, the model tied
	// "repeat the end" to having a time: the concert was left with no end.
	const prompt = textExtractionPrompt(HOY);
	const sinHora = /"startDate":"(\d{4}-\d{2}-\d{2})","endDate":"\1"/;

	expect(prompt).toMatch(sinHora);
});

// The three cases, exactly as the model should answer them. This tests the
// **parsing**, not that the model obeys: that can only be checked by a
// person with built-in AI in front of them.

test("un evento de un día llega con inicio y fin", async () => {
	const result = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Cena de fin de curso",
				startDate: "2026-06-20T21:00",
				endDate: "2026-06-20T21:00",
			}),
		),
		"Cena de fin de curso el 20 de junio a las 21:00 en casa de Marta.",
	);

	expect(result.startDate?.getDate()).toBe(20);
	expect(result.endDate?.getDate()).toBe(20);
});

test("algo que empieza y no dice cuándo acaba llega con fin ese mismo día", async () => {
	// HU-786: an event never has only a start. The model may still leave the
	// end empty; the code completes it, and the person adjusts it.
	const result = await generateEventFromText(
		answering(
			JSON.stringify({ title: "Curso", startDate: "2026-09-01", endDate: "" }),
		),
		"El curso empieza el 1 de septiembre.",
	);

	expect(result.startDate?.getMonth()).toBe(8);
	expect(result.endDate).toEqual(result.startDate);
	expect(result.allDay).toBe(true);
});

test("un plazo llega como fin, sin inicio inventado", async () => {
	// `calendarWindow` already knows how to export an event that only has an
	// end: it starts on that day. Setting the start to today would be
	// inventing data nobody gave.
	const result = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Entregar el formulario",
				startDate: "",
				endDate: "2026-06-30",
			}),
		),
		"Hay que entregar el formulario antes del 30 de junio.",
	);

	expect(result.startDate).toBeNull();
	expect(result.endDate?.getDate()).toBe(30);
});

test("un texto sin ningún evento se rechaza en vez de inventarlo", async () => {
	// The prompt asks for an empty title when there is no event; the
	// parsing turns that into an error, and the editor never opens with
	// garbage inside.
	await expect(
		generateEventFromText(
			answering(JSON.stringify({ title: "", description: "", location: "" })),
			"Recuerda comprar leche y pilas.",
		),
	).rejects.toThrow(GenerationError);
});

test("propaga el fallo del modelo en vez de tragárselo", async () => {
	const generate: GenerateContent = async () => {
		throw new Error("model unavailable");
	};

	await expect(
		generateEventFromText(generate, "Cena el jueves"),
	).rejects.toThrow("model unavailable");
});

test("un texto en blanco no llega a llamar al modelo", async () => {
	let llamado = false;
	const generate: GenerateContent = async () => {
		llamado = true;
		return "{}";
	};

	await expect(
		generateEventFromText(generate, "   \n  "),
	).rejects.toMatchObject({ reason: "empty" });
	expect(llamado).toBe(false);
});

test("un texto por encima del tope se rechaza antes de gastar tokens", async () => {
	let llamado = false;
	const generate: GenerateContent = async () => {
		llamado = true;
		return "{}";
	};

	await expect(
		generateEventFromText(generate, "a".repeat(MAX_TEXT_LENGTH + 1)),
	).rejects.toBeInstanceOf(TextInputError);
	expect(llamado).toBe(false);

	// Right at the cap it does pass: the limit is inclusive, and an
	// off-by-one error here would reject valid texts.
	await expect(
		generateEventFromText(
			answering(JSON.stringify({ title: "Cena" })),
			"a".repeat(MAX_TEXT_LENGTH),
		),
	).resolves.toMatchObject({ title: "Cena" });
});

test("el error de entrada no se confunde con el del modelo", async () => {
	// The interface gives different messages: "paste something" is not the
	// same as "I could not read it". If TextInputError inherited from
	// GenerationError, the component would mix them up.
	const error = await generateEventFromText(answering("{}"), "").catch(
		(cause: unknown) => cause,
	);

	expect(error).toBeInstanceOf(TextInputError);
	expect(error).not.toBeInstanceOf(GenerationError);
});

test("hay un ejemplo de rango de varios días con inicio y fin distintos", () => {
	const prompt = textExtractionPrompt(HOY);
	// 30 days after 2026-08-17 is 16 September: "del 16 al 18 de septiembre".
	expect(prompt).toContain("del 16 al 18 de septiembre");
	expect(prompt).toContain('"startDate":"2026-09-16","endDate":"2026-09-18"');
});

test("el prompt permite copiar el inicio en el fin y no lo trata como inventar", () => {
	const prompt = textExtractionPrompt(HOY);
	expect(prompt).toContain("Copying the start into the end is allowed");
});

test("hay un ejemplo de fecha única con hora sin fin explícito", () => {
	expect(textExtractionPrompt(HOY)).toContain("a las 21:00 en casa de Marta");
});

test("un enlace que está en el texto llega como infoUrl (GH-785)", async () => {
	const result = await generateEventFromText(
		answering(
			JSON.stringify({ title: "Feria", infoUrl: "https://feria.example/x" }),
		),
		"Feria del libro, info en https://feria.example/x",
	);

	expect(result.infoUrl).toBe("https://feria.example/x");
});

test("un enlace que el texto no trae se descarta: la IA no inventa URLs", async () => {
	const result = await generateEventFromText(
		answering(
			JSON.stringify({ title: "Feria", infoUrl: "https://inventado.example" }),
		),
		"Feria del libro el sábado",
	);

	expect(result).not.toHaveProperty("infoUrl");
});

test("el prompt de texto pide el enlace sólo si viene en el texto", () => {
	expect(textExtractionPrompt(HOY)).toContain(INFO_URL_RULE);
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

function parseAnswerExamples(prompt: string): Record<string, unknown>[] {
	const answers: Record<string, unknown>[] = [];
	for (const line of prompt.split("\n")) {
		const match = /^Answer:\s*(\{.*\})\s*$/.exec(line.trim());
		if (match?.[1]) {
			answers.push(JSON.parse(match[1]) as Record<string, unknown>);
		}
	}
	return answers;
}

function isMultiDayExample(example: Record<string, unknown>): boolean {
	const start =
		typeof example["startDate"] === "string" ? example["startDate"] : "";
	const end = typeof example["endDate"] === "string" ? example["endDate"] : "";
	const isoPrefix = /^\d{4}-\d{2}-\d{2}/;
	if (!isoPrefix.test(start) || !isoPrefix.test(end)) return false;
	return start.slice(0, 10) < end.slice(0, 10);
}

test("el prompt de texto explica kind con ejemplos para multiDay y window", () => {
	const lines = kindLinesOf(textExtractionPrompt(HOY));

	expect(lines).toMatch(/\bkind\b/);
	expect(lines).toContain("multiDay");
	expect(lines).toContain("window");
	expect(lines).toMatch(MULTI_DAY_EXAMPLE);
	expect(lines).toMatch(WINDOW_EXAMPLE);
});

test("los ejemplos del prompt de texto incluyen kind multiDay y window solo en eventos de varios días", () => {
	const examples = parseAnswerExamples(textExtractionPrompt(HOY));
	const multiDayExamples = examples.filter(isMultiDayExample);
	const nonMultiDayExamples = examples.filter((ex) => !isMultiDayExample(ex));

	expect(examples.length).toBeGreaterThanOrEqual(5);
	expect(
		multiDayExamples.some((example) => example["kind"] === "multiDay"),
	).toBe(true);
	expect(multiDayExamples.some((example) => example["kind"] === "window")).toBe(
		true,
	);
	for (const example of nonMultiDayExamples) {
		expect([undefined, ""]).toContain(example["kind"]);
	}
});

test("generateEventFromText conserva kind válido en varios días y lo omite si no aplica", async () => {
	const multiDay = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Festival de verano",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				kind: "multiDay",
			}),
		),
		"Festival de verano del 7 al 10 de julio.",
	);
	const singleDay = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Cena",
				startDate: "2026-07-07T21:00",
				endDate: "2026-07-07T23:00",
				kind: "window",
			}),
		),
		"Cena el 7 de julio a las 21:00.",
	);
	const invalidKind = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Feria",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				kind: "festival",
			}),
		),
		"Feria del 7 al 10 de julio.",
	);

	expect((multiDay as { kind?: unknown }).kind).toBe("multiDay");
	expect(singleDay).not.toHaveProperty("kind");
	expect(invalidKind).not.toHaveProperty("kind");
});

// ── Opening hours: shifts and closedDays (HU-1046) ──────────────────────────

test("el prompt de texto instruye al modelo a proponer shifts y closedDays", () => {
	const prompt = textExtractionPrompt(HOY);

	expect(prompt).toContain("shifts");
	expect(prompt).toContain("closedDays");
	expect(prompt).toContain("weekdays");
	expect(prompt).toContain("opens");
	expect(prompt).toContain("closes");
});

test("generateEventFromText conserva shifts y closedDays válidos y descarta los inválidos", async () => {
	const result = await generateEventFromText(
		answering(
			JSON.stringify({
				title: "Exposición de fotografía",
				startDate: "2026-06-01",
				endDate: "2026-06-30",
				kind: "window",
				shifts: [
					{
						startDate: "2026-06-01",
						endDate: "2026-06-30",
						weekdays: [2, 3, 4, 5],
						opens: "10:00",
						closes: "14:00",
					},
					{
						startDate: "2026-06-01",
						endDate: "2026-06-30",
						weekdays: [6],
						opens: "20:00",
						closes: "10:00",
					},
				],
				closedDays: ["2026-06-08", "todos los lunes"],
			}),
		),
		"Exposición de fotografía en junio, de martes a viernes de 10:00 a 14:00. Cerrado el 8 de junio.",
	);

	expect((result as { shifts?: unknown }).shifts).toEqual([
		{
			startDate: new Date(2026, 5, 1),
			endDate: new Date(2026, 5, 30),
			weekdays: [2, 3, 4, 5],
			opens: "10:00",
			closes: "14:00",
		},
	]);
	expect((result as { closedDays?: unknown }).closedDays).toEqual([
		new Date(2026, 5, 8),
	]);
});
