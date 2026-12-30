import { describe, expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";

interface YamlLine {
	readonly indent: number;
	readonly text: string;
}

interface ParsedStep {
	readonly name: string | undefined;
	readonly uses: string | undefined;
	readonly run: string | undefined;
	readonly with: ReadonlyMap<string, string>;
}

const PINNED_ACTION_REF = /@[0-9a-f]{40}$/;
const SETUP_JAVA =
	"actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880";

function isQuote(ch: string | undefined): ch is '"' | "'" {
	return ch === '"' || ch === "'";
}

function nextQuote(
	current: '"' | "'" | null,
	ch: string | undefined,
	prev: string | undefined,
): '"' | "'" | null {
	if (current) {
		return ch === current && prev !== "\\" ? null : current;
	}
	return isQuote(ch) ? ch : null;
}

/** Strips YAML comments outside single- or double-quoted strings. */
function stripYamlComment(line: string): string {
	let quote: '"' | "'" | null = null;
	for (let i = 0; i < line.length; i += 1) {
		const ch = line[i];
		const prev = line[i - 1];
		if (!quote && ch === "#" && (i === 0 || prev === " " || prev === "\t")) {
			return line.slice(0, i);
		}
		quote = nextQuote(quote, ch, prev);
	}
	return line;
}

function unquote(value: string): string {
	const trimmed = value.trim();
	const first = trimmed[0];
	if (trimmed.length >= 2 && isQuote(first) && trimmed.endsWith(first)) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

/** Extracts top-level job line blocks from a GitHub Actions workflow YAML. */
function extractJobBlocks(source: string): Map<string, YamlLine[]> {
	const jobs = new Map<string, YamlLine[]>();
	let inJobs = false;
	let currentJob: string | null = null;

	for (const rawLine of source.split(/\r?\n/)) {
		const withoutComment = stripYamlComment(rawLine);
		const text = withoutComment.trim();
		if (text === "") {
			continue;
		}
		const indent = withoutComment.length - withoutComment.trimStart().length;

		if (indent === 0) {
			inJobs = text === "jobs:";
			currentJob = null;
			continue;
		}
		if (!inJobs) {
			continue;
		}
		if (indent === 2) {
			const match = /^([a-zA-Z0-9_-]+):\s*$/.exec(text);
			currentJob = match?.[1] ?? null;
			if (currentJob) {
				jobs.set(currentJob, []);
			}
			continue;
		}
		if (currentJob) {
			jobs.get(currentJob)?.push({ indent, text });
		}
	}

	return jobs;
}

function sliceSection(
	lines: readonly YamlLine[],
	key: string,
	parentIndent?: number,
): YamlLine[] {
	const headerIndex = lines.findIndex(
		(line) =>
			line.text === `${key}:` &&
			(parentIndent === undefined || line.indent === parentIndent),
	);
	if (headerIndex === -1) {
		return [];
	}
	const headerIndent = lines[headerIndex]?.indent ?? 0;
	const section: YamlLine[] = [];
	for (let i = headerIndex + 1; i < lines.length; i += 1) {
		const line = lines[i];
		if (!line || line.indent <= headerIndent) {
			break;
		}
		section.push(line);
	}
	return section;
}

function parseTopLevelScalars(
	lines: readonly YamlLine[],
	indent: number,
): Map<string, string> {
	const map = new Map<string, string>();
	for (const line of lines) {
		if (line.indent !== indent) {
			continue;
		}
		const match = /^([a-zA-Z0-9_-]+):\s+(.+)$/.exec(line.text);
		if (match?.[1] !== undefined && match[2] !== undefined) {
			map.set(match[1], unquote(match[2]));
		}
	}
	return map;
}

function readBlockLines(
	step: readonly YamlLine[],
	startIndex: number,
	keyIndent: number,
): string {
	const body: string[] = [];
	for (let i = startIndex + 1; i < step.length; i += 1) {
		const line = step[i];
		if (!line || line.indent <= keyIndent) {
			break;
		}
		body.push(line.text);
	}
	return body.join("\n");
}

function parseStep(step: readonly YamlLine[]): ParsedStep {
	let name: string | undefined;
	let uses: string | undefined;
	let run: string | undefined;
	const withMap = new Map<string, string>();
	const firstIndent = step[0]?.indent ?? 0;

	for (let i = 0; i < step.length; i += 1) {
		const line = step[i];
		if (!line) {
			continue;
		}
		const normalized =
			i === 0 && line.text.startsWith("- ")
				? line.text.slice(2).trimStart()
				: line.text;
		const keyIndent =
			i === 0 && line.text.startsWith("- ") ? line.indent + 2 : line.indent;
		if (
			i > 0 &&
			line.indent !== firstIndent + 2 &&
			line.indent !== firstIndent
		) {
			continue;
		}

		const nameMatch = /^name:\s+(.+)$/.exec(normalized);
		if (nameMatch?.[1] !== undefined) {
			name = unquote(nameMatch[1]);
			continue;
		}
		const usesMatch = /^uses:\s+(.+)$/.exec(normalized);
		if (usesMatch?.[1] !== undefined) {
			uses = unquote(usesMatch[1]);
			continue;
		}
		const runMatch = /^run:\s*(.*)$/.exec(normalized);
		if (runMatch?.[1] !== undefined) {
			const value = runMatch[1].trim();
			if (/^[|>][+-]?$/.test(value)) {
				run = readBlockLines(step, i, keyIndent);
			} else {
				run = unquote(value);
			}
			continue;
		}
		if (normalized === "with:") {
			for (let j = i + 1; j < step.length; j += 1) {
				const entry = step[j];
				if (!entry || entry.indent <= keyIndent) {
					break;
				}
				const kv = /^([a-zA-Z0-9_-]+):\s+(.+)$/.exec(entry.text);
				if (kv?.[1] !== undefined && kv[2] !== undefined) {
					withMap.set(kv[1], unquote(kv[2]));
				}
			}
		}
	}

	return { name, uses, run, with: withMap };
}

function extractSteps(lines: readonly YamlLine[]): ParsedStep[] {
	const stepLines = sliceSection(lines, "steps", 4);
	const firstStepIndent = stepLines[0]?.indent;
	if (firstStepIndent === undefined) {
		return [];
	}

	const groups: YamlLine[][] = [];
	for (const line of stepLines) {
		if (line.indent === firstStepIndent && line.text.startsWith("- ")) {
			groups.push([line]);
		} else {
			groups.at(-1)?.push(line);
		}
	}

	return groups.map(parseStep);
}

function normalizeShellCommand(command: string): string {
	return command
		.split(/\r?\n/)
		.filter((line) => !line.trimStart().startsWith("#"))
		.join(" ")
		.replace(/\\\s+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

describe(".github/workflows/ci.yml: job functions corre test:emulators contra emuladores (HU-1133)", () => {
	const jobs = extractJobBlocks(ciYml);
	const functionsLines = jobs.get("functions") ?? [];
	const steps = extractSteps(functionsLines);
	const scalars = parseTopLevelScalars(functionsLines, 4);

	test("el job functions existe y corre en ubuntu-latest", () => {
		expect(functionsLines.length).toBeGreaterThan(0);
		expect(scalars.get("runs-on")).toBe("ubuntu-latest");
	});

	test("instala Java 25 con el mismo setup-java pin que los demás jobs", () => {
		const javaSteps = steps.filter(
			(step) => step.uses?.startsWith("actions/setup-java") === true,
		);
		expect(javaSteps).toHaveLength(1);
		const java = javaSteps[0];
		expect(java?.uses).toMatch(PINNED_ACTION_REF);
		expect(java?.uses).toBe(SETUP_JAVA);
		expect(java?.with.get("distribution")).toBe("temurin");
		expect(java?.with.get("java-version")).toBe("25");
	});

	test("corre test:emulators dentro de firebase emulators:exec con --project demo-planu", () => {
		const execSteps = steps.filter(
			(step) =>
				step.run !== undefined && /\bfirebase emulators:exec\b/.test(step.run),
		);
		expect(execSteps).toHaveLength(1);
		const command = normalizeShellCommand(execSteps[0]?.run ?? "");
		expect(command).toMatch(
			/\bfirebase emulators:exec\b.*--config firebase\.e2e\.json\b.*--project demo-planu\b.*--only firestore,storage\b/,
		);
		expect(command).toMatch(
			/"npm run test:emulators --workspace @planu\/functions"/,
		);
	});

	test("el paso de emuladores va después de npm test", () => {
		const testIndex = steps.findIndex(
			(step) =>
				step.run !== undefined &&
				/npm run test --workspace @planu\/functions/.test(step.run),
		);
		const execIndex = steps.findIndex(
			(step) =>
				step.run !== undefined && /\bfirebase emulators:exec\b/.test(step.run),
		);
		expect(testIndex).toBeGreaterThanOrEqual(0);
		expect(execIndex).toBeGreaterThan(testIndex);
	});
});
