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
