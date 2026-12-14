import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

/**
 * Keeps Firestore and Storage out of the startup of every session.
 *
 * `firebase-provider.ts` is loaded on every visit, signed in or not, and
 * `loadDataServices()` brings the two SDKs in with `import()` only once there
 * is a session. A *static* import anywhere in the provider's graph of a module
 * that uses a runtime value of `firebase/firestore` or `firebase/storage`
 * defeats that: the bundler cannot split the SDK off, and a ~580 KB chunk
 * lands in startup. Type-only imports are erased and are fine; dynamic
 * `import()` is the way in. Runs in Node: it only reads files.
 */

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const PROVIDER = resolve(SRC, "infrastructure/firebase/firebase-provider.ts");
const HEAVY = /^firebase\/(firestore|storage)(\/|$)/;

/** Comments dropped, so a sentence saying "import x from y" is no edge. */
const stripComments = (source: string) =>
	source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * The specifiers a module needs at runtime, statically: `import`/`export …
 * from` and side-effect imports. Drops `import type`, and named lists whose
 * every entry is `type X` (erased by TypeScript). Dynamic `import()` is no edge.
 */
function staticRuntimeSpecifiers(source: string): string[] {
	const code = stripComments(source);
	const fromShape =
		/\b(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;
	const fromEdges = [...code.matchAll(fromShape)].flatMap((m) => {
		const [, , typeOnly, clause = "", spec = ""] = m;
		if (typeOnly) return [];
		const named = /\{([^}]*)\}/.exec(clause)?.[1];
		const hasDefaultOrNamespace = /^\s*[\w$*]/.test(clause);
		if (named !== undefined && !hasDefaultOrNamespace) {
			const entries = named
				.split(",")
				.map((e) => e.trim())
				.filter(Boolean);
			if (entries.every((e) => /^type\s/.test(e))) return [];
		}
		return [spec];
	});
	const sideEffect = [...code.matchAll(/^\s*import\s*["']([^"']+)["']/gm)].map(
		(m) => m[1] as string,
	);
	return [...fromEdges, ...sideEffect];
}

function resolveRelative(from: string, spec: string): string | undefined {
	const base = resolve(dirname(from), spec);
	const candidates = [
		base,
		base.replace(/\.js$/, ".ts"),
		`${base}.ts`,
		resolve(base, "index.ts"),
	];
	return candidates.find((c) => c.endsWith(".ts") && existsSync(c));
}

/** Every module reachable through static imports, with who pulled it in. */
function staticGraph(entry: string) {
	const seen = new Map<string, string[]>([[entry, [entry]]]);
	const offenders: string[] = [];
	const queue = [entry];
	while (queue.length) {
		const file = queue.shift() as string;
		const path = seen.get(file) as string[];
		for (const spec of staticRuntimeSpecifiers(readFileSync(file, "utf8"))) {
			if (HEAVY.test(spec)) {
				offenders.push(
					`${[...path, spec].map((p) => (p.startsWith("/") ? relative(SRC, p) : p)).join(" → ")}`,
				);
			} else if (spec.startsWith(".")) {
				const next = resolveRelative(file, spec);
				if (next && !seen.has(next)) {
					seen.set(next, [...path, next]);
					queue.push(next);
				}
			}
		}
	}
	return { modules: [...seen.keys()], offenders };
}

describe("firebase-provider keeps Firestore and Storage out of startup", () => {
	const { modules, offenders } = staticGraph(PROVIDER);

	test("the walk reaches the provider's own imports, or it proves nothing", () => {
		expect(modules.length).toBeGreaterThan(3);
	});

	test("no runtime import of firebase/firestore or firebase/storage is static", () => {
		expect(
			offenders,
			"load these with `await import()` inside loadDataServices' path",
		).toEqual([]);
	});

	test("the detector tells runtime imports from erased and dynamic ones", () => {
		const specs = staticRuntimeSpecifiers(`
			import type { A } from "t1";
			import { type B, type C } from "t2";
			import { type D, e } from "t3";
			import f from "t4";
			import * as g from "t5";
			import "t6";
			export { h } from "t7";
			export type { I } from "t8";
			const x = await import("t9");
			// import j from "t10";
		`);
		expect(specs).toEqual(["t3", "t4", "t5", "t7", "t6"]);
	});
});
