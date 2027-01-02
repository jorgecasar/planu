import { describe, expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";

/** The text of one top-level job, header excluded. */
function job(name: string): string {
	const from = ciYml.indexOf(`\n  ${name}:\n`);
	if (from === -1) return "";
	const body = ciYml.slice(from + name.length + 5);
	const end = body.search(/\n {2}[a-z0-9_-]+:\n/);
	return end === -1 ? body : body.slice(0, end);
}

describe(".github/workflows/ci.yml runs only what a pull request touches (HU-1488)", () => {
	test.each([
		["verify", "web"],
		["e2e", "e2e"],
		["lighthouse", "lighthouse"],
		["functions", "functions"],
	])(
		"%s asks the selection script and skips steps, not the job",
		(name, key) => {
			const text = job(name);

			expect(text).toContain('node scripts/ci-select.js >> "$GITHUB_OUTPUT"');
			expect(text).toContain("fetch-depth: 0");
			expect(text).toContain(`steps.select.outputs.${key}`);
			// A job skipped by `if` would leave its required check without a result.
			expect(text).not.toMatch(/^ {4}if:/m);
		},
	);

	test("the workflow is not filtered by path", () => {
		expect(ciYml).not.toMatch(/^ {4}paths(-ignore)?:/m);
		expect(job("verify")).toContain("steps.select.outputs.coverage");
	});
});
