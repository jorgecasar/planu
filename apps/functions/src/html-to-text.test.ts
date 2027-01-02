import { describe, expect, it } from "vitest";
import { htmlToText, MAX_TEXT_CHARS } from "./html-to-text.js";

describe("htmlToText", () => {
	it("takes the title and the visible text, one block per line", () => {
		const page = htmlToText(`<!doctype html><html><head>
			<title> Concierto &amp; cena </title>
			<style>body { color: red }</style>
			<script>var secret = "x";</script>
			</head><body>
			<h1>Gran concierto</h1>
			<p>Sábado <b>20</b> de diciembre, a las 21:00</p>
			<ul><li>Sala Clamores</li><li>Madrid</li></ul>
			<noscript>Enable JS</noscript>
			<!-- a comment -->
			</body></html>`);

		expect(page.title).toBe("Concierto & cena");
		expect(page.text).toBe(
			"Gran concierto\nSábado 20 de diciembre, a las 21:00\nSala Clamores\nMadrid",
		);
	});

	it("never keeps the content of scripts, styles, templates or svg", () => {
		const { text } = htmlToText(
			`<body>a<script type="module">alert(1)</script>b<STYLE>x{}</STYLE>c<template><p>t</p></template>d<svg><text>s</text></svg>e<iframe>i</iframe>f</body>`,
		);
		expect(text).toBe("abcdef");
	});

	it("survives an unclosed script by dropping everything after it", () => {
		expect(htmlToText("<p>visible</p><script>never closed").text).toBe(
			"visible",
		);
	});

	it("decodes named and numeric entities", () => {
		expect(
			htmlToText(
				"<p>a&nbsp;b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x20AC;5 &euro; &aacute;&ntilde; &bogus;</p>",
			).text,
		).toBe("a b <c> \"d\" 'e' €5 € áñ &bogus;");
	});

	it("puts the page description and Event structured data first", () => {
		const page = htmlToText(`<html><head>
			<meta property="og:title" content="Festival de Jazz">
			<meta name="description" content="Tres días de jazz en el parque">
			<script type="application/ld+json">{"@type":"Event","name":"Jazz","startDate":"2027-06-01T20:00"}</script>
			<script type="application/ld+json">{"@type":"Organization","name":"Acme"}</script>
			</head><body><p>Cuerpo</p></body></html>`);

		expect(page.title).toBe("Festival de Jazz");
		expect(page.text).toBe(
			[
				"Tres días de jazz en el parque",
				'{"@type":"Event","name":"Jazz","startDate":"2027-06-01T20:00"}',
				"Cuerpo",
			].join("\n"),
		);
	});

	it("collapses whitespace and drops empty lines", () => {
		expect(
			htmlToText("<div>  a \n\n  b </div><div>\t</div><p>c</p>").text,
		).toBe("a b\nc");
	});

	it("caps the text", () => {
		const { text } = htmlToText(`<p>${"x".repeat(MAX_TEXT_CHARS * 2)}</p>`);
		expect(text.length).toBe(MAX_TEXT_CHARS);
	});

	it("has no title when the page has none", () => {
		expect(htmlToText("<p>hola</p>").title).toBe("");
	});
});

describe("htmlToText and names that only start like another", () => {
	it.each([
		"svg-icon",
		"title-bar",
		"style-provider",
		"script-loader-wrapper-element",
		"select_box",
		"svg:g",
	])("<%s> is not the element its name starts with", (name) => {
		expect(htmlToText(`<${name}>Feria</${name}><p>Sábado 20:00</p>`).text).toBe(
			"Feria\nSábado 20:00",
		);
	});

	it("<head-meta> does not start the head", () => {
		expect(htmlToText("<head-meta></head-meta><p>Feria</p>").text).toBe(
			"Feria",
		);
	});

	it("a drawing closed in its own tag hides nothing after it", () => {
		expect(htmlToText('<svg width="1" /><p>Feria</p>').text).toBe("Feria");
	});

	it("an entity named like an object's own method stays as written", () => {
		expect(htmlToText("<p>&toString; &valueOf;</p>").text).toBe(
			"&toString; &valueOf;",
		);
	});
});

describe("htmlToText on a hostile page", () => {
	it.each([
		"<title>",
		"<title ",
		"<meta ",
		"<script type=application/ld+json>",
		"<script ",
		"<!--",
		"<svg>",
		"<svg></svgx>",
		"<div ",
		"<",
		" ",
		"&",
	])(
		"2 MB of %j take time linear in its size",
		(piece) => {
			const page = piece.repeat(Math.ceil((2 * 1024 * 1024) / piece.length));
			const start = performance.now();
			htmlToText(page);
			// Quadratic, any of these took minutes; linear, well under a second.
			expect(performance.now() - start).toBeLessThan(5_000);
		},
		30_000,
	);

	it("a head with no closing tag ends where the body starts", () => {
		expect(
			htmlToText("<head><title>Feria</title>x<body><p>Sábado 20:00</p>"),
		).toEqual({ title: "Feria", text: "Sábado 20:00" });
	});

	it("what is inside a comment is not the page's", () => {
		expect(
			htmlToText('<!-- <meta name="description" content="old"> --><p>new</p>')
				.text,
		).toBe("new");
	});
});
