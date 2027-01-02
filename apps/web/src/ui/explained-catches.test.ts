import { expect, test } from "vitest";

const SOURCES = import.meta.glob(
	[
		"../**/*.ts",
		"!../**/*.test.ts",
		"!../generated/**",
		"!../infrastructure/local-cache.ts",
		"!../infrastructure/service-worker/**",
	],
	{ query: "?raw", import: "default", eager: true },
) as Record<string, string>;
const EXPLAINED =
	/(?:^|\s)\/\/|\/\*|\b(?:report[A-Za-z]*|captureException)(?:\?\.)?\s*\(|console\.(?:error|warn)\s*\(/m;

test("every parameterless catch explains why it degrades or reports", () => {
	expect(Object.keys(SOURCES).length).toBeGreaterThan(0);
	const missing: string[] = [];
	for (const [path, src] of Object.entries(SOURCES)) {
		const file = path.replace(/^\.\//, "src/ui/").replace(/^\.\.\//, "src/");
		for (const m of src.matchAll(/\bcatch\s*\{/g)) {
			let i = m.index + m[0].length;
			for (let d = 1; d > 0 && i < src.length; i++)
				d += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0;
			if (!EXPLAINED.test(src.slice(m.index + m[0].length, i - 1)))
				missing.push(`${file}:${src.slice(0, m.index).split("\n").length}`);
		}
	}
	expect(missing).toEqual([]);
});
