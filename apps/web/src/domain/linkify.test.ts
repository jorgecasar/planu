import { describe, expect, test } from "vitest";
import { isHttpUrl, linkify } from "./linkify.js";

describe("isHttpUrl", () => {
	test.each([
		"https://example.com",
		"http://example.com/path?q=1#x",
		"HTTPS://EXAMPLE.COM",
	])("acepta %s", (url) => {
		expect(isHttpUrl(url)).toBe(true);
	});

	test.each([
		"",
		"javascript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"ftp://example.com",
		"mailto:a@b.c",
		"//example.com",
		"example.com",
		"https://",
		"https://exa mple.com",
		" javascript:alert(1)",
	])("rechaza %j", (url) => {
		expect(isHttpUrl(url)).toBe(false);
	});
});

describe("linkify", () => {
	test("un texto sin enlaces es un único trozo de texto", () => {
		expect(linkify("Cena en casa")).toEqual([{ text: "Cena en casa" }]);
	});

	test("un texto vacío no da trozos", () => {
		expect(linkify("")).toEqual([]);
	});

	test("separa el enlace del texto que lo rodea", () => {
		expect(linkify("Entradas en https://tickets.example/a?b=1 ya")).toEqual([
			{ text: "Entradas en " },
			{
				text: "https://tickets.example/a?b=1",
				href: "https://tickets.example/a?b=1",
			},
			{ text: " ya" },
		]);
	});

	test("la puntuación final no forma parte del enlace", () => {
		expect(linkify("Mira https://example.com/x. ¡Ven!")).toEqual([
			{ text: "Mira " },
			{ text: "https://example.com/x", href: "https://example.com/x" },
			{ text: ". ¡Ven!" },
		]);
		expect(linkify("(ver http://example.com),")).toEqual([
			{ text: "(ver " },
			{ text: "http://example.com", href: "http://example.com" },
			{ text: ")," },
		]);
	});

	test("conserva un paréntesis que el enlace abrió", () => {
		const url = "https://es.wikipedia.org/wiki/Planu_(app)";
		expect(linkify(url)).toEqual([{ text: url, href: url }]);
	});

	test("varios enlaces", () => {
		expect(linkify("http://a.example y https://b.example")).toEqual([
			{ text: "http://a.example", href: "http://a.example" },
			{ text: " y " },
			{ text: "https://b.example", href: "https://b.example" },
		]);
	});

	test("otros esquemas se quedan como texto", () => {
		const text = "javascript:alert(1) data:text/html,x ftp://x.example";
		expect(linkify(text)).toEqual([{ text }]);
	});

	test("el HTML no se interpreta: se queda como texto", () => {
		expect(linkify('<a href="javascript:x">hola</a>')).toEqual([
			{ text: '<a href="javascript:x">hola</a>' },
		]);
	});

	test("las comillas y los ángulos cortan el enlace", () => {
		expect(linkify('"https://example.com/a"<b>')).toEqual([
			{ text: '"' },
			{ text: "https://example.com/a", href: "https://example.com/a" },
			{ text: '"<b>' },
		]);
	});
});

const LINKIFY_MODULE = "./linkify.js";

type ExtractHttpUrls = (text: string) => string[];
type IsOnlyUrl = (text: string) => boolean;

async function loadLinkifyUrlHelpers(): Promise<{
	extractHttpUrls?: ExtractHttpUrls;
	isOnlyUrl?: IsOnlyUrl;
}> {
	try {
		return (await import(/* @vite-ignore */ LINKIFY_MODULE)) as {
			extractHttpUrls?: ExtractHttpUrls;
			isOnlyUrl?: IsOnlyUrl;
		};
	} catch {
		// Fallback so missing exports fail through expect() rather than module load.
		return {};
	}
}

describe("extractHttpUrls", () => {
	test("returns an empty array when the text has no http(s) URLs", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(extractHttpUrls("")).toEqual([]);
		expect(extractHttpUrls("Cena el sábado a las 21:00 en casa")).toEqual([]);
	});

	test("extracts http and https URLs in order, trimming trailing sentence punctuation", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(
			extractHttpUrls(
				"Mira https://example.com/fiesta. Entradas en (http://tickets.example/a?x=1), info en https://es.wikipedia.org/wiki/Planu_(app)!",
			),
		).toEqual([
			"https://example.com/fiesta",
			"http://tickets.example/a?x=1",
			"https://es.wikipedia.org/wiki/Planu_(app)",
		]);
	});

	test("ignores non-http(s) schemes and malformed candidates", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(
			extractHttpUrls(
				"javascript:alert(1) data:text/html,x ftp://files.example/a mailto:a@b.c example.com https://",
			),
		).toEqual([]);
		expect(
			extractHttpUrls(
				"ftp://files.example/a https://ok.example/1 javascript:alert(1) http://ok.example/2",
			),
		).toEqual(["https://ok.example/1", "http://ok.example/2"]);
	});

	test("deduplicates repeated URLs while preserving first-seen order", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(
			extractHttpUrls(
				"Primero https://a.example/1 luego https://b.example/2 y otra vez https://a.example/1",
			),
		).toEqual(["https://a.example/1", "https://b.example/2"]);
	});

	test("caps extracted URLs at 3 unique URLs per text", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(
			extractHttpUrls(
				"https://a.example https://b.example https://c.example https://d.example https://e.example",
			),
		).toEqual(["https://a.example", "https://b.example", "https://c.example"]);
	});

	test("deduplicates before applying the 3-URL limit", async () => {
		const { extractHttpUrls } = await loadLinkifyUrlHelpers();
		expect(extractHttpUrls).toBeDefined();
		if (!extractHttpUrls) return;

		expect(
			extractHttpUrls(
				"https://a.example https://a.example https://b.example https://c.example https://d.example",
			),
		).toEqual(["https://a.example", "https://b.example", "https://c.example"]);
	});
});

describe("isOnlyUrl", () => {
	test.each([
		"https://example.com/evento",
		"http://example.com/path?a=1#top",
		"  https://example.com/evento\n",
		"\thttps://es.wikipedia.org/wiki/Planu_(app)  ",
	])(
		"returns true for a single http(s) URL with no other text: %j",
		async (input) => {
			const { isOnlyUrl } = await loadLinkifyUrlHelpers();
			expect(isOnlyUrl).toBeDefined();
			if (!isOnlyUrl) return;

			expect(isOnlyUrl(input)).toBe(true);
		},
	);

	test.each([
		"",
		"   ",
		"\n\t",
		"Cena el sábado en casa",
		"Mira https://example.com/evento",
		"https://example.com/evento ¡Ven!",
		"Entradas: https://example.com/evento mañana",
		"https://a.example https://b.example",
		"https://a.example\nhttps://a.example",
		"ftp://example.com/file",
		"javascript:alert(1)",
		"mailto:hola@example.com",
		"example.com/evento",
		"https://",
	])(
		"returns false when input is not a single http(s) URL alone: %j",
		async (input) => {
			const { isOnlyUrl } = await loadLinkifyUrlHelpers();
			expect(isOnlyUrl).toBeDefined();
			if (!isOnlyUrl) return;

			expect(isOnlyUrl(input)).toBe(false);
		},
	);
});
