import { describe, expect, test } from "vitest";

/**
 * Verifies the navigation contract and acyclicity of `apps/web/src/ui/`
 * (HU-865): `NavigateRequest` lives in its own module instead of `app-shell.ts`,
 * no UI module imports `app-shell.ts`, and `apps/web/src/ui/` contains no
 * circular imports (matching what `madge` checks across static, type-only,
 * side-effect and dynamic imports).
 *
 * Lives under `src/ui/` and reads the sources via Vite's raw `import.meta.glob`
 * so `npm test` runs it in the browser test suite.
 */

const rawSources = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"], {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

/** Non-test `.ts` sources under `apps/web/src/ui/`, keyed by POSIX path. */
const SOURCES: Record<string, string> = Object.fromEntries(
	Object.entries(rawSources).map(([key, value]) => [
		key.replace(/^\.\//, ""),
		value,
	]),
);

/**
 * Strips `//` and `/* ... *\/` comments while keeping string literals intact.
 * Preserving line comments in the same pass as block comments prevents a `/*`
 * inside a `//` comment (such as `// ... /app/events/*`) from swallowing code.
 */
function stripComments(source: string): string {
	return source.replace(
		/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
		(_match, literal: string | undefined) => literal ?? "",
	);
}

/**
 * Extracts every module specifier imported or re-exported by a TypeScript
 * source: static `import`/`export ... from`, `import type`, side-effect
 * `import "..."`, and dynamic `import("...")`.
 */
function extractSpecifiers(source: string): string[] {
	const code = stripComments(source);
	const patterns = [
		/\b(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/g,
		/(?:^|;)\s*import\s*["']([^"']+)["']/gm,
		/\bimport\s*\(\s*["']([^"']+)["']/g,
	];
	return patterns.flatMap((pattern) =>
		[...code.matchAll(pattern)].map((match) => match[1] as string),
	);
}

/**
 * Resolves a relative specifier from a POSIX path inside `src/ui/` against
 * the known source map. Returns `null` when the target leaves `src/ui/` or
 * does not match any source file.
 */
function resolveUiTarget(
	from: string,
	specifier: string,
	knownFiles: ReadonlySet<string>,
): string | null {
	if (!specifier.startsWith(".")) return null;
	const parts = from.split("/").slice(0, -1);
	for (const segment of specifier.split("/")) {
		if (!segment || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else {
			parts.push(segment);
		}
	}
	const resolved = parts.join("/");
	const candidates = [
		resolved,
		resolved.replace(/\.js$/, ".ts"),
		`${resolved}.ts`,
		`${resolved}/index.ts`,
	];
	return candidates.find((candidate) => knownFiles.has(candidate)) ?? null;
}

/** Builds the directed import graph restricted to `src/ui/` source files. */
function buildImportGraph(
	sources: Readonly<Record<string, string>>,
): Map<string, string[]> {
	const knownFiles = new Set(Object.keys(sources));
	const graph = new Map<string, string[]>();
	for (const file of [...knownFiles].sort()) {
		const targets = new Set<string>();
		for (const spec of extractSpecifiers(sources[file] ?? "")) {
			const target = resolveUiTarget(file, spec, knownFiles);
			if (target !== null) targets.add(target);
		}
		graph.set(file, [...targets].sort());
	}
	return graph;
}

/** Returns deterministic cycle descriptions (`a.ts -> b.ts -> a.ts`) if any exist. */
function findCycles(graph: ReadonlyMap<string, readonly string[]>): string[] {
	const cycles: string[] = [];
	const state = new Map<string, "visiting" | "done">();
	const stack: string[] = [];

	function visit(node: string): void {
		state.set(node, "visiting");
		stack.push(node);
		for (const next of graph.get(node) ?? []) {
			const status = state.get(next);
			if (status === "visiting") {
				const start = stack.indexOf(next);
				cycles.push([...stack.slice(start), next].join(" -> "));
			} else if (status === undefined) {
				visit(next);
			}
		}
		stack.pop();
		state.set(node, "done");
	}

	for (const node of [...graph.keys()].sort()) {
		if (state.get(node) === undefined) visit(node);
	}
	return cycles;
}

const UI_GRAPH = buildImportGraph(SOURCES);

describe("NavigateRequest lives in its own module and ui/ has no import cycles", () => {
	test("the glob loads the ui sources, including app-shell and the event pages", () => {
		expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
		expect(SOURCES["app-shell.ts"]).toBeDefined();
		expect(SOURCES["events/events-view.ts"]).toBeDefined();
		expect(SOURCES["events/event-route.ts"]).toBeDefined();
		expect(SOURCES["events/event-page.ts"]).toBeDefined();
		expect(SOURCES["events/new-event-page.ts"]).toBeDefined();
	});

	test("NavigateRequest is declared and exported in its own dedicated module, not in app-shell", () => {
		const declarers = Object.entries(SOURCES)
			.filter(([, source]) =>
				/\bexport\s+(?:interface|type)\s+NavigateRequest\b/.test(
					stripComments(source),
				),
			)
			.map(([file]) => file)
			.sort();

		expect(declarers).toHaveLength(1);
		const owner = declarers[0] ?? "";
		expect(owner).not.toBe("app-shell.ts");

		const ownerCode = stripComments(SOURCES[owner] ?? "");
		expect(
			/@customElement\b/.test(ownerCode),
			`${owner} should be a dedicated module, not a custom element`,
		).toBe(false);
		expect(UI_GRAPH.get(owner) ?? []).not.toContain("app-shell.ts");
	});

	test("app-shell imports NavigateRequest from its dedicated module instead of declaring it", () => {
		const declarers = Object.entries(SOURCES)
			.filter(([, source]) =>
				/\bexport\s+(?:interface|type)\s+NavigateRequest\b/.test(
					stripComments(source),
				),
			)
			.map(([file]) => file)
			.sort();
		const owner = declarers[0] ?? "";
		const shellCode = stripComments(SOURCES["app-shell.ts"] ?? "");

		expect(
			/\b(?:interface|type)\s+NavigateRequest\b/.test(shellCode),
			"app-shell.ts must not declare NavigateRequest",
		).toBe(false);
		expect(UI_GRAPH.get("app-shell.ts") ?? []).toContain(owner);
	});

	test("no page or module under ui/ imports from app-shell", () => {
		const importers = [...UI_GRAPH.entries()]
			.filter(([, targets]) => targets.includes("app-shell.ts"))
			.map(([file]) => file);

		expect(
			importers,
			"pages must import NavigateRequest from its own module, not from app-shell",
		).toEqual([]);
	});

	test("there are no circular imports anywhere in apps/web/src/ui", () => {
		const cycles = findCycles(UI_GRAPH);

		expect(
			cycles,
			"apps/web/src/ui must have no circular imports (madge)",
		).toEqual([]);
	});
});

describe("the import parser and cycle detector catch real edges and cycles", () => {
	test.each([
		['import { a } from "./a.js";', "./a.js"],
		[
			'import type { NavigateRequest } from "../app-shell.js";',
			"../app-shell.js",
		],
		['export * from "./c.js";', "./c.js"],
		['export type { D } from "./d.js";', "./d.js"],
		['import "./events-view.js";', "./events-view.js"],
		[
			'const load = () => import("./events/events-view.js");',
			"./events/events-view.js",
		],
		['import {\n\ta,\n\tb,\n} from "./g.js";', "./g.js"],
	])("extracts %s", (source, expected) => {
		expect(extractSpecifiers(source)).toContain(expected);
	});

	test("ignores comments, including /* inside a line comment", () => {
		const source = [
			"// The shell enters `/app/events/*` through this module.",
			'import "./events-view.js";',
			'/* import { x } from "./ignored.js"; */',
			'// import { y } from "./also-ignored.js";',
		].join("\n");

		expect(extractSpecifiers(source)).toEqual(["./events-view.js"]);
	});

	test("reports cycles in a cyclic graph and none in an acyclic graph", () => {
		const acyclic = new Map<string, string[]>([
			["a.ts", ["b.ts"]],
			["b.ts", ["c.ts"]],
			["c.ts", []],
		]);
		const cyclic = new Map<string, string[]>([
			["a.ts", ["b.ts"]],
			["b.ts", ["c.ts"]],
			["c.ts", ["a.ts"]],
		]);

		expect(findCycles(acyclic)).toEqual([]);
		expect(findCycles(cyclic)).toEqual(["a.ts -> b.ts -> c.ts -> a.ts"]);
	});
});
