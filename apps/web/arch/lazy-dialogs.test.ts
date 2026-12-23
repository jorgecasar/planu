import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

/**
 * Keeps the heavy dialogs out of the events listing's chunk.
 *
 * The event editor (with the AI generator and the tag and cover fields) and
 * the share dialog only matter after a click. `events-view.ts` and
 * `event-card.ts` load them with `import()` on first use; a *static* import
 * of either anywhere in the listing's graph folds them back into the chunk
 * every signed-in visit downloads. Type-only imports are erased and fine.
 * The event's own page (#805) is a route of its own, loaded the same way by
 * `event-route.ts`, so it is held to the same rule.
 * Runs in Node: it only reads files.
 */

const UI = fileURLToPath(new URL("../src/ui", import.meta.url));
const ENTRY = resolve(UI, "events/events-view.ts");
const LAZY = [
	"events/event-editor.ts",
	"events/ai-event-generator.ts",
	"sharing/share-dialog.ts",
	"events/event-page.ts",
].map((f) => resolve(UI, f));

const stripComments = (source: string) =>
	source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Runtime specifiers reached statically; `import type` and `import()` are no edge. */
function staticRuntimeSpecifiers(source: string): string[] {
	const code = stripComments(source);
	const fromShape =
		/\b(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;
	const fromEdges = [...code.matchAll(fromShape)].flatMap((m) => {
		const [, , typeOnly, clause = "", spec = ""] = m;
		if (typeOnly) return [];
		const named = /\{([^}]*)\}/.exec(clause)?.[1];
		if (named !== undefined && !/^\s*[\w$*]/.test(clause)) {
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
	return [base, base.replace(/\.js$/, ".ts"), `${base}.ts`].find(
		(c) => c.endsWith(".ts") && existsSync(c),
	);
}

function staticGraph(entry: string) {
	const seen = new Map<string, string[]>([[entry, [entry]]]);
	const queue = [entry];
	while (queue.length) {
		const file = queue.shift() as string;
		for (const spec of staticRuntimeSpecifiers(readFileSync(file, "utf8"))) {
			if (!spec.startsWith(".")) continue;
			const next = resolveRelative(file, spec);
			if (next && !seen.has(next)) {
				seen.set(next, [...(seen.get(file) as string[]), next]);
				queue.push(next);
			}
		}
	}
	return seen;
}

describe("the events listing loads its heavy dialogs lazily", () => {
	const graph = staticGraph(ENTRY);

	test("the walk reaches the listing's own imports, or it proves nothing", () => {
		expect(graph.size).toBeGreaterThan(5);
		expect(graph.has(resolve(UI, "events/event-card.ts"))).toBe(true);
	});

	test("no static import reaches the editor, the AI generator, the share dialog or the event page", () => {
		const offenders = LAZY.filter((f) => graph.has(f)).map((f) =>
			(graph.get(f) as string[]).map((p) => relative(UI, p)).join(" → "),
		);
		expect(offenders, "load these with `import()` on first use").toEqual([]);
	});

	test("the detector ignores type-only and dynamic imports", () => {
		expect(
			staticRuntimeSpecifiers(`
				import type { A } from "./a.js";
				import { type B } from "./b.js";
				import "./c.js";
				const m = await import("./d.js");
			`),
		).toEqual(["./c.js"]);
	});
});

/**
 * The editor's own first paint (#798): the AI block only shows when creating
 * with AI available, so the generator and its generation machinery load with
 * `import()` when the editor opens for a new event, not in the editor's chunk.
 */
describe("the event editor loads the AI generator lazily", () => {
	const graph = staticGraph(resolve(UI, "events/event-editor.ts"));
	// The generator and the extraction it runs; the tag suggestions only
	// share `strip-code-fence.ts` with the latter.
	const lazy = ["events/ai-event-generator.ts", "events/generate-event.ts"].map(
		(f) => resolve(UI, f),
	);

	test("the walk reaches the editor's own imports, or it proves nothing", () => {
		expect(graph.has(resolve(UI, "events/cover-field.ts"))).toBe(true);
	});

	test("no static import reaches the AI generator or its extraction", () => {
		const offenders = lazy
			.filter((f) => graph.has(f))
			.map((f) =>
				(graph.get(f) as string[]).map((p) => relative(UI, p)).join(" → "),
			);
		expect(
			offenders,
			"load it with `import()` when the block may show",
		).toEqual([]);
	});
});

/**
 * The inbox (GH-804) stays out of the always-loaded shell: `app-shell.ts`
 * reaches `inbox/inbox.ts` only with `import()`, and the page and the link
 * with it. A static import folds them, and the sharing code they bring, into
 * the shell, which sits at its gzip cap.
 */
describe("the shell loads the inbox lazily", () => {
	const graph = staticGraph(resolve(UI, "app-shell.ts"));
	const INBOX = [
		"inbox/inbox.ts",
		"inbox/inbox-link.ts",
		"inbox/inbox-page.ts",
		"sharing/invitations-inbox.ts",
		"sharing/received-invites-controller.ts",
	].map((f) => resolve(UI, f));

	test("the walk reaches the shell's own imports, or it proves nothing", () => {
		expect(graph.has(resolve(UI, "auth/guard.ts"))).toBe(true);
	});

	test("no static import reaches the inbox's modules", () => {
		const offenders = INBOX.filter((f) => graph.has(f)).map((f) =>
			(graph.get(f) as string[]).map((p) => relative(UI, p)).join(" → "),
		);
		expect(offenders, "load the inbox with `import()`").toEqual([]);
	});

	test("the listing's chunk brings the inbox, which its route relies on", () => {
		expect(staticGraph(ENTRY).has(resolve(UI, "inbox/inbox.ts"))).toBe(true);
	});
});
