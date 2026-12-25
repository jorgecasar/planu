import { describe, expect, test } from "vitest";
import { MAX_URL_LENGTH } from "./linkify.js";
import { utf8ByteLength } from "./utf8.js";

type PageContent = {
	url: string;
	title: string;
	text: string;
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
});
