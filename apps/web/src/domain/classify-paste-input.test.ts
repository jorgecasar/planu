import { expect, test } from "vitest";
import { MAX_URL_LENGTH } from "./linkify.js";

type PasteInput =
	| { kind: "empty" }
	| { kind: "link"; url: string }
	| { kind: "text"; text: string };

type ClassifyPasteInput = (raw: string) => PasteInput;

async function loadClassifier(): Promise<ClassifyPasteInput | undefined> {
	const mod = (await import("./linkify.js")) as {
		classifyPasteInput?: ClassifyPasteInput;
	};
	return mod.classifyPasteInput;
}

test("una entrada vacía o sólo con espacios se clasifica como empty", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(classify?.("")).toEqual({ kind: "empty" });
	expect(classify?.("   \n\t  ")).toEqual({ kind: "empty" });
});

test("un enlace http o https solo (con o sin espacios alrededor) se clasifica como link", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(classify?.("https://example.com/MARKER_CONCERT")).toEqual({
		kind: "link",
		url: "https://example.com/MARKER_CONCERT",
	});
	expect(classify?.("  http://example.com/MARKER_EVENT?id=42#info \n")).toEqual(
		{
			kind: "link",
			url: "http://example.com/MARKER_EVENT?id=42#info",
		},
	);
});

test("una dirección web sin protocolo se completa con https y se clasifica como link", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(classify?.("example.com/MARKER_BARE")).toEqual({
		kind: "link",
		url: "https://example.com/MARKER_BARE",
	});
	expect(classify?.("  www.example.es/MARKER_PLAN?day=1  ")).toEqual({
		kind: "link",
		url: "https://www.example.es/MARKER_PLAN?day=1",
	});
});

test("un texto libre sin enlaces se clasifica como text recortado", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(classify?.("  Dinner on Friday at 21:00 at MARKER_PLACE  ")).toEqual({
		kind: "text",
		text: "Dinner on Friday at 21:00 at MARKER_PLACE",
	});
});

test("un texto con un enlace acompañado de palabras, o con varios enlaces, se clasifica como text", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(
		classify?.("Concert on Saturday https://example.com/MARKER_MIXED"),
	).toEqual({
		kind: "text",
		text: "Concert on Saturday https://example.com/MARKER_MIXED",
	});
	expect(
		classify?.(
			"https://example.com/MARKER_ONE\nhttps://example.com/MARKER_TWO",
		),
	).toEqual({
		kind: "text",
		text: "https://example.com/MARKER_ONE\nhttps://example.com/MARKER_TWO",
	});
});

test("un protocolo que no es http/https o una URL que supera el límite se clasifican como text", async () => {
	expect(await import("./linkify.js")).toHaveProperty("classifyPasteInput");
	const classify = await loadClassifier();

	expect(classify?.("javascript:alert(1)")).toEqual({
		kind: "text",
		text: "javascript:alert(1)",
	});
	expect(classify?.("ftp://example.com/MARKER_FTP")).toEqual({
		kind: "text",
		text: "ftp://example.com/MARKER_FTP",
	});

	const tooLong = `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`;
	expect(classify?.(tooLong)).toEqual({
		kind: "text",
		text: tooLong,
	});
});
