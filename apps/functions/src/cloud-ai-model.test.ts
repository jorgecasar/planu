import { describe, expect, it } from "vitest";
import {
	MAX_CATALOG_ENTRIES,
	parseCatalog,
	planModels,
} from "./cloud-ai-model.js";

const catalog = (value: unknown) => JSON.stringify(value);
const GOOD = catalog({
	"gemini-test-a": { in: 0.25, out: 1.5 },
	"gemini-test-b": { in: 2, out: 12 },
});

describe("parseCatalog", () => {
	it("parses a valid catalog", () => {
		expect(parseCatalog(GOOD)?.get("gemini-test-b")).toEqual({
			in: 2,
			out: 12,
		});
	});

	it("rejects everything that is not a valid catalog, without throwing", () => {
		const bad: unknown[] = [
			undefined,
			null,
			42,
			"",
			"not json",
			"[]",
			"null",
			"{}",
			catalog({ "gpt-4": { in: 1, out: 1 } }),
			catalog({ "gemini-X": { in: 1, out: 1 } }),
			catalog({ "gemini-": { in: 1, out: 1 } }),
			catalog({ [`gemini-${"a".repeat(62)}`]: { in: 1, out: 1 } }),
			catalog({ "gemini-a": { in: -1, out: 1 } }),
			catalog({ "gemini-a": { in: 1, out: 101 } }),
			catalog({ "gemini-a": { in: "1", out: 1 } }),
			catalog({ "gemini-a": { in: 1 } }),
			catalog({ "gemini-a": 3 }),
			'{"gemini-a":{"in":1e999,"out":1}}',
			// one bad entry spoils all
			catalog({ "gemini-a": { in: 1, out: 1 }, "bad id": { in: 1, out: 1 } }),
			catalog(
				Object.fromEntries(
					Array.from({ length: MAX_CATALOG_ENTRIES + 1 }, (_, i) => [
						`gemini-m${i}`,
						{ in: 1, out: 1 },
					]),
				),
			),
		];
		for (const value of bad) expect(parseCatalog(value)).toBeUndefined();
	});

	it("accepts a price of zero and the ceiling", () => {
		expect(
			parseCatalog(catalog({ "gemini-a": { in: 0, out: 100 } })),
		).toBeDefined();
	});
});

describe("planModels", () => {
	const A = { model: "gemini-test-a", price: { in: 0.25, out: 1.5 } };
	const B = { model: "gemini-test-b", price: { in: 2, out: 12 } };

	it("uses the configured model, with the fallback for the retry", () => {
		expect(planModels("gemini-test-b", "gemini-test-a", GOOD)).toEqual({
			...B,
			fallback: A,
		});
	});

	it("has no fallback when it is missing, invalid, unlisted or the same model", () => {
		for (const fb of [undefined, "", "gemini-unlisted", "gemini-test-b", 3]) {
			expect(planModels("gemini-test-b", fb, GOOD)).toEqual(B);
		}
	});

	it("uses the fallback as the model when the configured one is not usable", () => {
		for (const m of [
			undefined,
			"",
			"gemini-unlisted",
			null,
			42,
			{},
			"__proto__",
			"constructor",
			"toString",
			" gemini-test-b",
		]) {
			expect(planModels(m, "gemini-test-a", GOOD)).toEqual(A);
		}
	});

	it("is undefined when neither is usable or the catalog is invalid", () => {
		expect(planModels("gemini-unlisted", "gemini-other", GOOD)).toBeUndefined();
		expect(planModels(undefined, undefined, GOOD)).toBeUndefined();
		for (const raw of [
			undefined,
			"",
			"{",
			catalog({ "gemini-test-b": { in: -1, out: 1 } }),
		]) {
			expect(planModels("gemini-test-b", "gemini-test-b", raw)).toBeUndefined();
		}
	});
});
