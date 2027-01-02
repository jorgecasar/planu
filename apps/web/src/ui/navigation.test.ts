import { describe, expect, test } from "vitest";

/**
 * Watches the navigation type boundary between `app-shell.ts` and the pages
 * under `src/ui/` (HU-865).
 *
 * `app-shell.ts` loads the route chunks lazily with `import()`. When pages
 * imported `NavigateRequest` back from `app-shell.ts`, those edges closed
 * import cycles through the shell. Keeping `NavigateRequest` in its own leaf
 * module (`navigation.ts`), imported as a type only, breaks every cycle
 * through `app-shell.ts` without touching any dynamic `import()` or chunk
 * split.
 */

const UI_SOURCES = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"], {
	query: "?raw",
	import: "default",
	eager: true,
}) as Record<string, string>;

const SHELL_FILE = "./app-shell.ts";
const NAVIGATION_FILE = "./navigation.ts";

/**
 * Strips line and block comments while keeping string and template literals
 * intact, so `/*` inside a `//` comment (`// /app/events/*`) or a template
 * literal (`` `${EVENTS_PATH}/*` ``) never swallows following imports.
 */
function stripComments(source: string): string {
	return source.replace(
		/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
		(match) => (match.startsWith("/") ? "" : match),
	);
}

/** Every module specifier a source imports: static, type, re-export, side-effect and dynamic. */
function extractSpecifiers(source: string): string[] {
	const code = stripComments(source);
	return [
		/\b(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/g,
		/\bimport\s*["']([^"']+)["']/g,
		/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
	].flatMap((shape) => [...code.matchAll(shape)].map((m) => m[1] as string));
}

/** Dynamic `import("...")` specifiers only, sorted for stable assertions. */
function extractDynamicSpecifiers(source: string): string[] {
	const code = stripComments(source);
	return [...code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)]
		.map((m) => m[1] as string)
		.sort();
}

/** Resolves a relative specifier from a `ui/` source key to another key in `sources`. */
function resolveRelative(
	fromFile: string,
	spec: string,
	sources: Record<string, string>,
): string | undefined {
	if (!spec.startsWith(".")) return undefined;
	const parts = fromFile.replace(/^\.\//, "").split("/");
	parts.pop();

	for (const segment of spec.split("/")) {
		if (!segment || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return undefined;
			parts.pop();
		} else {
			parts.push(segment);
		}
	}

	const joined = parts.join("/");
	const candidates = [
		`./${joined}`,
		`./${joined.replace(/\.js$/, ".ts")}`,
		`./${joined}.ts`,
	];
	return candidates.find((candidate) => Object.hasOwn(sources, candidate));
}

interface SymbolImport {
	spec: string;
	target: string | undefined;
	typeOnly: boolean;
}

/** Finds every `import ... from "..."` statement in `source` that imports `symbol`. */
function findSymbolImports(
	file: string,
	source: string,
	symbol: string,
	sources: Record<string, string>,
): SymbolImport[] {
	const code = stripComments(source);
	const symbolPattern = new RegExp(`\\b${symbol}\\b`);
	const inlineTypePattern = new RegExp(`\\btype\\s+${symbol}\\b`);
	const importShape =
		/\bimport\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;

	const results: SymbolImport[] = [];
	for (const match of code.matchAll(importShape)) {
		const [, typeKeyword, clause = "", spec = ""] = match;
		if (!symbolPattern.test(clause)) continue;
		results.push({
			spec,
			target: resolveRelative(file, spec, sources),
			typeOnly: Boolean(typeKeyword) || inlineTypePattern.test(clause),
		});
	}
	return results;
}

/** Builds the directed intra-`ui/` import graph (static, type and dynamic). */
function buildGraph(sources: Record<string, string>): Map<string, string[]> {
	const graph = new Map<string, string[]>();
	for (const [file, source] of Object.entries(sources)) {
		const edges = new Set<string>();
		for (const spec of extractSpecifiers(source)) {
			const resolved = resolveRelative(file, spec, sources);
			if (resolved) edges.add(resolved);
		}
		graph.set(file, [...edges].sort());
	}
	return graph;
}

/** Finds all simple directed cycles passing through any node in `targets`. */
function findCyclesThrough(
	sources: Record<string, string>,
	targets: ReadonlySet<string>,
): string[] {
	const graph = buildGraph(sources);
	const cycles = new Set<string>();

	for (const start of targets) {
		if (!graph.has(start)) continue;
		const stack = [start];
		const onStack = new Set<string>([start]);

		const walk = (node: string): void => {
			for (const next of graph.get(node) ?? []) {
				if (next === start) {
					cycles.add([...stack, start].join(" -> "));
				} else if (!onStack.has(next)) {
					onStack.add(next);
					stack.push(next);
					walk(next);
					stack.pop();
					onStack.delete(next);
				}
			}
		};

		walk(start);
	}

	return [...cycles].sort();
}

describe("NavigateRequest lives in its own module outside app-shell", () => {
	test("the glob reads the ui sources, including app-shell and the event pages", () => {
		expect(Object.keys(UI_SOURCES).length).toBeGreaterThan(20);
		expect(Object.hasOwn(UI_SOURCES, SHELL_FILE)).toBe(true);
		expect(Object.hasOwn(UI_SOURCES, "./events/events-view.ts")).toBe(true);
		expect(Object.hasOwn(UI_SOURCES, "./events/event-route.ts")).toBe(true);
		expect(Object.hasOwn(UI_SOURCES, "./events/event-page.ts")).toBe(true);
		expect(Object.hasOwn(UI_SOURCES, "./events/new-event-page.ts")).toBe(true);
	});

	test("navigation.ts defines and exports NavigateRequest as a leaf module with no imports", () => {
		const navSource = UI_SOURCES[NAVIGATION_FILE];
		expect(navSource, "apps/web/src/ui/navigation.ts must exist").toBeDefined();

		const navCode = stripComments(navSource ?? "");
		expect(navCode).toMatch(
			/\bexport\s+(?:interface|type)\s+NavigateRequest\b/,
		);
		expect(navCode).toMatch(/\bpath\s*:\s*string\b/);
		expect(navCode).toMatch(/\breplace\?\s*:\s*boolean\b/);
		expect(extractSpecifiers(navSource ?? "")).toEqual([]);
	});

	test("app-shell.ts imports NavigateRequest as a type from navigation.ts and neither declares nor re-exports it", () => {
		const shellSource = UI_SOURCES[SHELL_FILE] ?? "";
		const shellCode = stripComments(shellSource);

		expect(shellCode).not.toMatch(/\b(?:interface|type)\s+NavigateRequest\b/);
		expect(shellCode).not.toMatch(/\bexport\b[^;]*\bNavigateRequest\b/);
		expect(
			findSymbolImports(SHELL_FILE, shellSource, "NavigateRequest", UI_SOURCES),
		).toEqual([
			{
				spec: "./navigation.js",
				target: NAVIGATION_FILE,
				typeOnly: true,
			},
		]);
	});

	test("no ui source module imports from app-shell", () => {
		const offenders = Object.entries(UI_SOURCES).flatMap(([file, source]) =>
			extractSpecifiers(source)
				.filter(
					(spec) => resolveRelative(file, spec, UI_SOURCES) === SHELL_FILE,
				)
				.map((spec) => `${file} imports "${spec}"`),
		);

		expect(offenders).toEqual([]);
	});

	test("every ui module using NavigateRequest imports it as a type from navigation.ts", () => {
		const consumers = Object.entries(UI_SOURCES)
			.filter(
				([file, source]) =>
					file !== NAVIGATION_FILE &&
					/\bNavigateRequest\b/.test(stripComments(source)),
			)
			.map(([file]) => file)
			.sort();

		expect(consumers).toContain(SHELL_FILE);
		expect(consumers).toContain("./events/events-view.ts");
		expect(consumers).toContain("./events/event-route.ts");
		expect(consumers).toContain("./events/event-page.ts");
		expect(consumers).toContain("./events/new-event-page.ts");

		const invalidImports = consumers.flatMap((file) => {
			const imports = findSymbolImports(
				file,
				UI_SOURCES[file] ?? "",
				"NavigateRequest",
				UI_SOURCES,
			);
			const valid =
				imports.length === 1 &&
				imports[0]?.target === NAVIGATION_FILE &&
				imports[0]?.typeOnly === true;
			return valid ? [] : [`${file}: ${JSON.stringify(imports)}`];
		});

		expect(invalidImports).toEqual([]);
	});

	test("no import cycle in apps/web/src/ui passes through app-shell.ts or navigation.ts", () => {
		const cycles = findCyclesThrough(
			UI_SOURCES,
			new Set([SHELL_FILE, NAVIGATION_FILE]),
		);

		expect(cycles).toEqual([]);
	});

	test("existing dynamic import() chunk boundaries in app-shell and event pages are preserved", () => {
		expect(extractDynamicSpecifiers(UI_SOURCES[SHELL_FILE] ?? "")).toContain(
			"./events/events-view.js",
		);
		expect(extractDynamicSpecifiers(UI_SOURCES[SHELL_FILE] ?? "")).toContain(
			"./profile/profile-view.js",
		);
		expect(extractDynamicSpecifiers(UI_SOURCES[SHELL_FILE] ?? "")).toContain(
			"./shell-deferred.js",
		);
		expect(
			extractDynamicSpecifiers(UI_SOURCES["./events/events-view.ts"] ?? ""),
		).toContain("./event-route.js");
		expect(
			extractDynamicSpecifiers(UI_SOURCES["./events/event-route.ts"] ?? ""),
		).toContain("./event-page.js");
		expect(
			extractDynamicSpecifiers(UI_SOURCES["./events/event-page.ts"] ?? ""),
		).toContain("../sharing/share-dialog.js");
		expect(
			extractDynamicSpecifiers(UI_SOURCES["./events/new-event-page.ts"] ?? ""),
		).toContain("./ai-event-generator.js");
	});
});

describe("the import analyser sees every edge and handles comment edge cases", () => {
	test("extractSpecifiers detects static, type, re-export, side-effect and dynamic imports", () => {
		const sample = `
			import { a } from "./a.js";
			import type { B } from "../b.js";
			export { c } from "./c.js";
			import "./d.js";
			const load = () => import("./e.js");
		`;

		expect(extractSpecifiers(sample)).toEqual([
			"./a.js",
			"../b.js",
			"./c.js",
			"./d.js",
			"./e.js",
		]);
	});

	test("a line comment or template literal containing /* does not hide subsequent imports", () => {
		const sample = [
			"// Always loaded before this page (the shell enters /app/events/* first).",
			'import "./events-view.js";',
			"const route = `/app/events/*`;",
			'const loadProfile = () => import("./profile/profile-view.js");',
			'/* block comment mentioning import "./ignored.js"; */',
			'import type { NavigateRequest } from "../app-shell.js";',
		].join("\n");

		expect(extractSpecifiers(sample).sort()).toEqual([
			"../app-shell.js",
			"./events-view.js",
			"./profile/profile-view.js",
		]);
	});

	test("findCyclesThrough detects a cycle through a target module", () => {
		const synthetic: Record<string, string> = {
			"./app-shell.ts": 'const load = () => import("./events/page.js");',
			"./events/page.ts":
				'import type { NavigateRequest } from "../app-shell.js";',
		};

		expect(findCyclesThrough(synthetic, new Set(["./app-shell.ts"]))).toEqual([
			"./app-shell.ts -> ./events/page.ts -> ./app-shell.ts",
		]);
	});
});
