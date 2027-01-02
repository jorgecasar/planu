import { describe, expect, test } from "vitest";
import { MAX_URL_LENGTH } from "./linkify.js";
import { PageReadError, type PageReadErrorReason } from "./page-read-error.js";
import { utf8ByteLength } from "./utf8.js";

type PageContent = {
	url: string;
	title: string;
	text: string;
};

type FailedPageRead = {
	url: string;
	reason: PageReadErrorReason;
};

type ExtractedEvent = {
	title: string;
	description: string;
	location: string;
	startDate: Date | null;
	endDate: Date | null;
	allDay: boolean;
	tags: string[];
	/** El «Más información» elegido entre las URL reales, cuando hay una. */
	infoUrl?: string;
	/** URL cuyas páginas no se pudieron leer, en el orden en que se intentaron. */
	failedUrls: string[];
	/** Motivo de fallo por cada URL no leída, en el mismo orden. */
	failedPageReads?: FailedPageRead[];
};

type ReadPage = (url: string) => Promise<PageContent>;
type GenerateContent = (parts: { text: string }[]) => Promise<string>;

type EventFromLinksModule = {
	extractEventFromLinks?: (options: {
		text: string;
		urls: string[];
		today: Date;
		readPage: ReadPage;
		generate: GenerateContent;
	}) => Promise<ExtractedEvent>;
	MAX_DESCRIPTION_BYTES?: number;
};

const MODULE = "./event-from-links.js";

async function loadEventFromLinks(): Promise<EventFromLinksModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as EventFromLinksModule;
	} catch {
		// El módulo aún no existe antes de la implementación.
		return {};
	}
}

const today = new Date(2026, 11, 25);

const pageOf = (
	url: string,
	title = "Página",
	text = "Contenido de la página oficial.",
): PageContent => ({ url, title, text });

function eventAnswer(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		title: "Festival de Verano",
		description: "Un festival de música al aire libre.",
		location: "Parque del Este",
		startDate: "2026-07-10",
		endDate: "2026-07-12",
		tags: ["música", "verano"],
		...overrides,
	});
}

describe("extractEventFromLinks", () => {
	test("expone la función de extracción y el tope de descripción en bytes", async () => {
		const mod = await loadEventFromLinks();
		expect(mod.extractEventFromLinks).toBeDefined();
		expect(mod.MAX_DESCRIPTION_BYTES).toBe(5000);
	});

	test("una URL: se lee la página, se combina con el texto y la URL queda en infoUrl", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const leidas: string[] = [];
		const readPage: ReadPage = async (url) => {
			leidas.push(url);
			return pageOf(url, "Festival", "Entradas y horario en la web oficial.");
		};
		let enviado = "";
		const generate: GenerateContent = async (parts) => {
			enviado = parts.map((p) => p.text).join("\n");
			return eventAnswer();
		};

		const result = await extract({
			text: "Quiero ir al festival.",
			urls: ["https://festival.example/2026"],
			today,
			readPage,
			generate,
		});

		expect(leidas).toEqual(["https://festival.example/2026"]);
		expect(enviado).toContain("Quiero ir al festival.");
		expect(enviado).toContain("Entradas y horario en la web oficial.");
		expect(result.infoUrl).toBe("https://festival.example/2026");
		expect(result.failedUrls).toEqual([]);
		expect(result.title).toBe("Festival de Verano");
		expect(result.description).toBe("Un festival de música al aire libre.");
		expect(result.startDate?.getDate()).toBe(10);
		expect(result.endDate?.getDate()).toBe(12);
	});

	test("dos o más: se leen todas, la IA elige infoUrl entre las reales y las otras quedan en la descripción", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const leidas: string[] = [];
		const readPage: ReadPage = async (url) => {
			leidas.push(url);
			return pageOf(url);
		};
		const generate: GenerateContent = async () =>
			eventAnswer({
				infoUrl: "https://b.example/evento",
				description:
					"Más información en https://a.example/evento y entradas en https://b.example/evento.",
			});

		const result = await extract({
			text: "Concierto con dos enlaces.",
			urls: ["https://a.example/evento", "https://b.example/evento"],
			today,
			readPage,
			generate,
		});

		expect(leidas).toEqual([
			"https://a.example/evento",
			"https://b.example/evento",
		]);
		expect(result.infoUrl).toBe("https://b.example/evento");
		expect(result.description).toContain("https://a.example/evento");
		expect(result.failedUrls).toEqual([]);
	});

	test("la IA no elige un infoUrl que no sea una de las URL reales", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const readPage: ReadPage = async (url) => pageOf(url);
		const generate: GenerateContent = async () =>
			eventAnswer({ infoUrl: "https://inventado.example/otro" });

		const result = await extract({
			text: "Concierto.",
			urls: ["https://a.example/evento", "https://b.example/evento"],
			today,
			readPage,
			generate,
		});

		expect(result.infoUrl).toBeUndefined();
	});

	test("si una página no se puede leer se usa el texto y se devuelven las que fallaron", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const readPage: ReadPage = async (url) => {
			if (url === "https://fail.example/") throw new Error("no se leyó");
			return pageOf(url, "OK", "Contenido de la página buena.");
		};
		const generate: GenerateContent = async () => eventAnswer();

		const result = await extract({
			urls: ["https://fail.example/", "https://ok.example/"],
			text: "Texto del usuario.",
			today,
			readPage,
			generate,
		});

		expect(result.failedUrls).toEqual(["https://fail.example/"]);
		expect(result.description).toContain("Texto del usuario.");
		expect(result.title).toBe("Festival de Verano");
	});

	test("la descripción no supera los 5000 bytes UTF-8", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const readPage: ReadPage = async (url) => pageOf(url);
		const largo = "é".repeat(3000); // 6000 bytes
		const generate: GenerateContent = async () =>
			eventAnswer({ description: `Inicio ${largo}` });

		const result = await extract({
			text: "Texto.",
			urls: ["https://a.example/"],
			today,
			readPage,
			generate,
		});

		expect(utf8ByteLength(result.description)).toBeLessThanOrEqual(5000);
		expect(result.description).toContain("Inicio");
	});

	test("infoUrl no supera los 2048 bytes", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const readPage: ReadPage = async (url) => pageOf(url);
		const largo = "a".repeat(3000);
		const generate: GenerateContent = async () =>
			eventAnswer({ infoUrl: `https://${largo}.com/evento` });

		const result = await extract({
			text: "Texto.",
			urls: ["https://a.example/"],
			today,
			readPage,
			generate,
		});

		expect(utf8ByteLength(result.infoUrl ?? "")).toBeLessThanOrEqual(
			MAX_URL_LENGTH,
		);
	});

	test("si una lectura falla por timeout y el reintento funciona, se reintenta una vez y no figura como fallida", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const url = "https://slow-then-ok.example/MARKER_RETRY_OK";
		let calls = 0;
		const readPage: ReadPage = async (target) => {
			calls += 1;
			if (calls === 1) {
				throw new PageReadError("timeout", {
					cause: new Error("MARKER_FIRST_TIMEOUT"),
				});
			}
			return pageOf(target, "OK", "MARKER_RETRY_BODY");
		};
		let enviado = "";
		const generate: GenerateContent = async (parts) => {
			enviado = parts.map((p) => p.text).join("\n");
			return eventAnswer();
		};

		const result = await extract({
			text: "Texto del usuario.",
			urls: [url],
			today,
			readPage,
			generate,
		});

		expect(calls).toBe(2);
		expect(enviado).toContain("MARKER_RETRY_BODY");
		expect(result.failedUrls).toEqual([]);
		expect(result.failedPageReads).toEqual([]);
	});

	test("si una lectura falla por timeout dos veces, se reintenta una sola vez y devuelve motivo timeout", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const url = "https://always-slow.example/MARKER_RETRY_FAIL";
		let calls = 0;
		const readPage: ReadPage = async () => {
			calls += 1;
			throw new PageReadError("timeout", {
				cause: new Error("MARKER_TIMEOUT_INTERNAL"),
			});
		};
		const generate: GenerateContent = async () => eventAnswer();

		const result = await extract({
			text: "MARKER_USER_TEXT",
			urls: [url],
			today,
			readPage,
			generate,
		});

		expect(calls).toBe(2);
		expect(result.failedUrls).toEqual([url]);
		expect(result.failedPageReads).toEqual([{ url, reason: "timeout" }]);
		expect(result.description).toContain("MARKER_USER_TEXT");
	});

	test.each<Exclude<PageReadErrorReason, "timeout">>([
		"invalid-url",
		"blocked-address",
		"too-large",
		"unreadable",
		"signed-out",
		"rate-limited",
		"app-check",
		"offline",
		"service",
		"unknown",
	])(
		"con motivo %s no se reintenta y se informa ese motivo",
		async (reason) => {
			const mod = await loadEventFromLinks();
			const extract = mod.extractEventFromLinks;
			expect(extract).toBeDefined();
			if (!extract) return;

			const url = `https://fail.example/MARKER_NO_RETRY_${reason}`;
			let calls = 0;
			const readPage: ReadPage = async () => {
				calls += 1;
				throw new PageReadError(reason, {
					cause: new Error("MARKER_INTERNAL_CAUSE"),
				});
			};
			const generate: GenerateContent = async () => eventAnswer();

			const result = await extract({
				text: "Texto del usuario.",
				urls: [url],
				today,
				readPage,
				generate,
			});

			expect(calls).toBe(1);
			expect(result.failedUrls).toEqual([url]);
			expect(result.failedPageReads).toEqual([{ url, reason }]);
		},
	);

	test("un error genérico no se reintenta y se informa como unknown sin filtrar su mensaje", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const url = "https://boom.example/MARKER_GENERIC";
		let calls = 0;
		const readPage: ReadPage = async () => {
			calls += 1;
			throw new Error("MARKER_INTERNAL_BOOM");
		};
		const generate: GenerateContent = async () => eventAnswer();

		const result = await extract({
			text: "Texto del usuario.",
			urls: [url],
			today,
			readPage,
			generate,
		});

		expect(calls).toBe(1);
		expect(result.failedUrls).toEqual([url]);
		expect(result.failedPageReads).toEqual([{ url, reason: "unknown" }]);
		expect(JSON.stringify(result.failedPageReads)).not.toContain(
			"MARKER_INTERNAL_BOOM",
		);
	});

	test("con varios enlaces, sólo reintenta los timeout y conserva el orden y el motivo de cada fallo", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const timeoutFail = "https://timeout-fail.example/MARKER_1";
		const timeoutRecover = "https://timeout-ok.example/MARKER_2";
		const blocked = "https://blocked.example/MARKER_3";
		const ok = "https://ok.example/MARKER_4";
		const counts = new Map<string, number>();

		const readPage: ReadPage = async (url) => {
			const attempt = (counts.get(url) ?? 0) + 1;
			counts.set(url, attempt);
			if (url === timeoutFail) throw new PageReadError("timeout");
			if (url === timeoutRecover && attempt === 1) {
				throw new PageReadError("timeout");
			}
			if (url === blocked) throw new PageReadError("blocked-address");
			return pageOf(url, "OK", `MARKER_BODY_${url}`);
		};
		const generate: GenerateContent = async () => eventAnswer();

		const result = await extract({
			text: "Texto.",
			urls: [timeoutFail, timeoutRecover, blocked, ok],
			today,
			readPage,
			generate,
		});

		expect(counts.get(timeoutFail)).toBe(2);
		expect(counts.get(timeoutRecover)).toBe(2);
		expect(counts.get(blocked)).toBe(1);
		expect(counts.get(ok)).toBe(1);
		expect(result.failedUrls).toEqual([timeoutFail, blocked]);
		expect(result.failedPageReads).toEqual([
			{ url: timeoutFail, reason: "timeout" },
			{ url: blocked, reason: "blocked-address" },
		]);
	});

	test("el prompt de enlaces incluye kind con ejemplos para multiDay y window", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		let sentPrompt = "";
		await extract({
			text: "Festival del 7 al 10 de julio.",
			urls: ["https://festival.example/2026"],
			today,
			readPage: async (url) => pageOf(url),
			generate: async (parts) => {
				sentPrompt = parts[0]?.text ?? "";
				return eventAnswer({ kind: "multiDay" });
			},
		});

		const kindLines = sentPrompt
			.split("\n")
			.filter((line) => /\bkind\b|multiDay|window/i.test(line))
			.join("\n");

		expect(kindLines).toMatch(/\bkind\b/);
		expect(kindLines).toContain("multiDay");
		expect(kindLines).toContain("window");
		expect(kindLines).toMatch(
			/festival|conference|congress|congreso|camp|trip|viaje|retreat|tour|workshop|taller|course|curso|hackathon|summit|jornadas|championship|tournament|torneo|seminar|seminario|bootcamp|convention|convención/i,
		);
		expect(kindLines).toMatch(
			/circus|circo|exhibition|exhibit|exposición|expo|fair|feria|market|mercado|museum|museo|theatre|theater|teatro|show|espectáculo|season|temporada|play|obra|cinema|cine|pop-?up|gallery|galería|park|parque|musical|opera|ópera|ballet|installation|instalación/i,
		);
	});

	test("conserva kind válido en eventos de varios días y lo omite si es de un día o inválido", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const readPage: ReadPage = async (url) => pageOf(url);
		const multiDay = await extract({
			text: "Festival del 10 al 12 de julio.",
			urls: ["https://festival.example/2026"],
			today,
			readPage,
			generate: async () =>
				eventAnswer({
					startDate: "2026-07-10",
					endDate: "2026-07-12",
					kind: "multiDay",
				}),
		});
		const singleDay = await extract({
			text: "Concierto el 10 de julio.",
			urls: ["https://concierto.example/2026"],
			today,
			readPage,
			generate: async () =>
				eventAnswer({
					startDate: "2026-07-10",
					endDate: "2026-07-10",
					kind: "window",
				}),
		});
		const invalidKind = await extract({
			text: "Festival del 10 al 12 de julio.",
			urls: ["https://festival.example/2026"],
			today,
			readPage,
			generate: async () =>
				eventAnswer({
					startDate: "2026-07-10",
					endDate: "2026-07-12",
					kind: "unknown",
				}),
		});

		expect((multiDay as { kind?: unknown }).kind).toBe("multiDay");
		expect(singleDay).not.toHaveProperty("kind");
		expect(invalidKind).not.toHaveProperty("kind");
	});

	test("el prompt de enlaces instruye al modelo a proponer shifts y closedDays", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		let sentPrompt = "";
		await extract({
			text: "Exposición en el museo.",
			urls: ["https://museo.example/expo"],
			today,
			readPage: async (url) =>
				pageOf(
					url,
					"Expo",
					"De martes a domingo de 10:00 a 14:00. Lunes cerrado.",
				),
			generate: async (parts) => {
				sentPrompt = parts[0]?.text ?? "";
				return eventAnswer({ kind: "window" });
			},
		});

		expect(sentPrompt).toContain("shifts");
		expect(sentPrompt).toContain("closedDays");
		expect(sentPrompt).toContain("weekdays");
		expect(sentPrompt).toContain("opens");
		expect(sentPrompt).toContain("closes");
	});

	test("conserva shifts y closedDays válidos de la web y descarta los inválidos", async () => {
		const mod = await loadEventFromLinks();
		const extract = mod.extractEventFromLinks;
		expect(extract).toBeDefined();
		if (!extract) return;

		const result = await extract({
			text: "Exposición del 10 al 20 de julio.",
			urls: ["https://museo.example/expo"],
			today,
			readPage: async (url) =>
				pageOf(
					url,
					"Expo",
					"Abierto de 10:00 a 14:00. Cerrado el 13 de julio.",
				),
			generate: async () =>
				eventAnswer({
					startDate: "2026-07-10",
					endDate: "2026-07-20",
					kind: "window",
					shifts: [
						{
							startDate: "2026-07-10",
							endDate: "2026-07-20",
							weekdays: [2, 3, 4, 5, 6, 0],
							opens: "10:00",
							closes: "14:00",
						},
						{
							startDate: "2026-07-10",
							endDate: "2026-07-20",
							weekdays: [],
							opens: "16:00",
							closes: "20:00",
						},
					],
					closedDays: ["2026-07-13", "2026-02-30", "lunes"],
				}),
		});

		expect((result as { shifts?: unknown }).shifts).toEqual([
			{
				startDate: new Date(2026, 6, 10),
				endDate: new Date(2026, 6, 20),
				weekdays: [2, 3, 4, 5, 6, 0],
				opens: "10:00",
				closes: "14:00",
			},
		]);
		expect((result as { closedDays?: unknown }).closedDays).toEqual([
			new Date(2026, 6, 13),
		]);
	});
});
