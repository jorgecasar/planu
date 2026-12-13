import { expect, test } from "vitest";
import { toSdkParts } from "./ai-parts.js";

test("a text part gets the type Firebase AI 3 requires", () => {
	expect(toSdkParts([{ text: "Cena el jueves" }])).toEqual([
		{ type: "text", text: "Cena el jueves" },
	]);
});

test("an inline data part keeps its payload and gets its type", () => {
	const inlineData = { mimeType: "image/png", data: "AQID" };
	expect(toSdkParts([{ inlineData }])).toEqual([
		{ type: "inlineData", inlineData },
	]);
});

test("order is kept and an empty list stays empty", () => {
	const parts = toSdkParts([
		{ text: "uno" },
		{ inlineData: { mimeType: "image/png", data: "x" } },
		{ text: "dos" },
	]);
	expect(parts.map((part) => part.type)).toEqual([
		"text",
		"inlineData",
		"text",
	]);
	expect(toSdkParts([])).toEqual([]);
});
