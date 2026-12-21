import vendor from "@awesome.me/webawesome/dist/translations/es.js";
import { expect, test } from "vitest";
import { translation } from "./web-awesome-es.js";

const sample = (value: unknown, num: number) =>
	typeof value === "function" ? value(num) : value;

test("cada término copiado dice lo mismo que la traducción de Web Awesome", () => {
	for (const [term, value] of Object.entries(translation)) {
		const theirs = (vendor as unknown as Record<string, unknown>)[term];
		for (const num of [0, 1]) {
			expect(sample(value, num), term).toBe(sample(theirs, num));
		}
		if (term !== "numOptionsSelected") {
			expect(sample(value, 3), term).toBe(sample(theirs, 3));
		}
	}
});

test("varias opciones seleccionadas van en plural, a diferencia del original", () => {
	expect(translation.numOptionsSelected(3)).toBe("3 opciones seleccionadas");
});
