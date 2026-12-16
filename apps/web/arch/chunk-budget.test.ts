import { describe, expect, test } from "vitest";
import { BUDGET } from "../build-budget";
import {
	type BudgetConfig,
	checkChunkBudgets,
	chunkName,
} from "../chunk-budget";

const config: BudgetConfig = {
	defaultBytes: 1000,
	chunks: { app: 500, "events-view": 3000 },
};

describe("chunkName", () => {
	test.each([
		["app-C5N5wRLd.js", "app"],
		["index.esm-Ai09XA7U.js", "index.esm"],
		["chunk.JLZLYRTM-C22gJfpV.js", "chunk.JLZLYRTM"],
		["events-view-DT5hf0p_.js", "events-view"],
	])("%s -> %s", (file, name) => {
		expect(chunkName(file)).toBe(name);
	});
});

describe("checkChunkBudgets", () => {
	test("pasa si todo está dentro de su tope", () => {
		expect(
			checkChunkBudgets(
				[
					{ file: "app-AAAAAAAA.js", gzipBytes: 500 },
					{ file: "events-view-BBBBBBBB.js", gzipBytes: 2999 },
				],
				config,
			),
		).toEqual([]);
	});

	test("falla nombrando el chunk, su tamaño y el tope", () => {
		const [failure, ...rest] = checkChunkBudgets(
			[{ file: "events-view-BBBBBBBB.js", gzipBytes: 3001 }],
			config,
		);
		expect(rest).toEqual([]);
		expect(failure).toContain("events-view-BBBBBBBB.js");
		expect(failure).toContain("3001");
		expect(failure).toContain("3000");
	});

	test("un chunk sin entrada usa el tope por defecto", () => {
		expect(
			checkChunkBudgets(
				[{ file: "otro-CCCCCCCC.js", gzipBytes: 1000 }],
				config,
			),
		).toEqual([]);
		const [failure] = checkChunkBudgets(
			[{ file: "otro-CCCCCCCC.js", gzipBytes: 1001 }],
			config,
		);
		expect(failure).toContain("otro-CCCCCCCC.js");
		expect(failure).toContain("1000");
	});

	test("informa de todos los que se pasan", () => {
		expect(
			checkChunkBudgets(
				[
					{ file: "app-AAAAAAAA.js", gzipBytes: 501 },
					{ file: "otro-CCCCCCCC.js", gzipBytes: 1001 },
				],
				config,
			),
		).toHaveLength(2);
	});
});

describe("BUDGET", () => {
	// Vite names the entry after the input (`app.html` -> `app-<hash>.js`).
	test("el chunk de entrada tiene tope propio, más estricto que el de defecto", () => {
		const entry = BUDGET.chunks["app"];
		expect(entry).toBeDefined();
		expect(entry).toBeLessThan(BUDGET.defaultBytes);
	});
});
