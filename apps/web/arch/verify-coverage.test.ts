/**
 * HU-1486: Sonar measures the rules of `npm run verify`, and only its entry
 * point, which just runs git and npm, is left out.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import config from "../vitest.arch.config";

const sonar = readFileSync(
	fileURLToPath(new URL("../../../sonar-project.properties", import.meta.url)),
	"utf8",
);
const excluded = /^sonar\.coverage\.exclusions=(.*)$/m.exec(sonar)?.[1] ?? "";

describe("cobertura de npm run verify", () => {
	test("la pasada de arquitectura mide verify-lib.js", () => {
		const coverage = config.test?.coverage as
			| { include?: string[] }
			| undefined;

		expect(coverage?.include).toContain("**/scripts/verify-lib.js");
	});

	test("Sonar excluye el punto de entrada y no las reglas", () => {
		expect(excluded.split(",")).toContain("scripts/verify.js");
		expect(excluded.split(",")).not.toContain("scripts/verify-lib.js");
	});
});
