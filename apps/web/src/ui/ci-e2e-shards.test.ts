import { describe, expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";
import playwrightConfig from "../../playwright.config.ts?raw";

interface YamlLine {
	readonly indent: number;
	readonly text: string;
}

interface ParsedStep {
	readonly name: string | undefined;
	readonly uses: string | undefined;
	readonly ifExpr: string | undefined;
	readonly run: string | undefined;
	readonly with: ReadonlyMap<string, string>;
}

interface ParsedStrategy {
	readonly failFast: string | undefined;
	readonly shards: readonly string[];
}

const EXPECTED_ENV_KEYS = [
	"VITE_FIREBASE_API_KEY",
	"VITE_FIREBASE_AUTH_DOMAIN",
	"VITE_FIREBASE_PROJECT_ID",
	"VITE_FIREBASE_STORAGE_BUCKET",
	"VITE_FIREBASE_MESSAGING_SENDER_ID",
	"VITE_FIREBASE_APP_ID",
	"VITE_AI_CLOUD_FALLBACK",
] as const;

const PINNED_ACTION_REF = /@[0-9a-f]{40}$/;
const MATRIX_SHARD_EXPR = /\$\{\{\s*matrix\.shard\s*\}\}/g;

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

function parseStrategy(lines: readonly YamlLine[]): ParsedStrategy {
	const strategyLines = sliceSection(lines, "strategy", 4);
	const scalars = parseTopLevelScalars(strategyLines, 6);
	const matrixLines = sliceSection(strategyLines, "matrix", 6);
	const shards: string[] = [];

	const shardIndex = matrixLines.findIndex((line) =>
		/^shard:\s*(.*)$/.test(line.text),
	);
	if (shardIndex !== -1) {
		const shardLine = matrixLines[shardIndex];
		const match = /^shard:\s*(.*)$/.exec(shardLine?.text ?? "");
		const inline = match?.[1]?.trim() ?? "";
		if (inline.startsWith("[") && inline.endsWith("]")) {
			const inner = inline.slice(1, -1).trim();
			if (inner.length > 0) {
				for (const item of inner.split(",")) {
					shards.push(unquote(item));
				}
			}
		} else if (shardLine) {
			for (let i = shardIndex + 1; i < matrixLines.length; i += 1) {
				const item = matrixLines[i];
				if (!item || item.indent <= shardLine.indent) {
					break;
				}
				const seqMatch = /^-\s+(.+)$/.exec(item.text);
				if (seqMatch?.[1] !== undefined) {
					shards.push(unquote(seqMatch[1]));
				}
			}
		}
	}

	return {
		failFast: scalars.get("fail-fast"),
		shards,
	};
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
	let ifExpr: string | undefined;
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
		const ifMatch = /^if:\s+(.+)$/.exec(normalized);
		if (ifMatch?.[1] !== undefined) {
			ifExpr = unquote(ifMatch[1]);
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

	return { name, uses, ifExpr, run, with: withMap };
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

describe(".github/workflows/ci.yml e2e sharding (HU-962)", () => {
	const jobs = extractJobBlocks(ciYml);
	const e2eLines = jobs.get("e2e") ?? [];
	const strategy = parseStrategy(e2eLines);
	const scalars = parseTopLevelScalars(e2eLines, 4);
	const envKeys = [
		...parseTopLevelScalars(sliceSection(e2eLines, "env", 4), 6).keys(),
	];
	const steps = extractSteps(e2eLines);

	test("runs the e2e job as a matrix of shards [1, 2, 3] with fail-fast false", () => {
		expect(e2eLines.length).toBeGreaterThan(0);
		expect(strategy.failFast).toBe("false");
		expect(strategy.shards).toEqual(["1", "2", "3"]);
	});

	test("runs each shard with its own emulators, trace retention and matching --shard flag", () => {
		const e2eRunSteps = steps.filter(
			(step) => step.run !== undefined && /test:e2e/.test(step.run),
		);
		const command = normalizeShellCommand(e2eRunSteps[0]?.run ?? "");

		expect(e2eRunSteps).toHaveLength(1);
		expect(command).toMatch(
			/\bfirebase emulators:exec\b.*--project demo-planu\b.*--only auth,firestore,storage\b/,
		);
		expect(command).toMatch(
			/\bnpm run test:e2e --workspace @planu\/web --\s+(?=[^"]*--trace retain-on-failure)(?=[^"]*--shard=\$\{\{\s*matrix\.shard\s*\}\}\/3\b)/,
		);
		expect(command).not.toMatch(/--retries\b/);
	});

	test("uploads Playwright traces with a unique artifact name per shard", () => {
		const uploadSteps = steps.filter(
			(step) => step.uses?.startsWith("actions/upload-artifact") === true,
		);
		const traceStep = uploadSteps.find(
			(step) => step.with.get("path") === "apps/web/test-results/",
		);
		const artifactName = traceStep?.with.get("name") ?? "";
		const expandedNames = strategy.shards.map((shard) =>
			artifactName.replace(MATRIX_SHARD_EXPR, shard),
		);

		expect(traceStep).toBeDefined();
		expect(traceStep?.ifExpr).toBe("failure()");
		expect(artifactName).toMatch(/\$\{\{\s*matrix\.shard\s*\}\}/);
		expect(new Set(expandedNames).size).toBe(3);
	});

	test("does not download shared artifacts between shards", () => {
		const downloadSteps = steps.filter(
			(step) => step.uses?.startsWith("actions/download-artifact") === true,
		);

		expect(downloadSteps).toHaveLength(0);
	});

	test("no continue-on-error on e2e; deploy needs verify and e2e", () => {
		const actionRefs = steps
			.map((step) => step.uses)
			.filter((uses): uses is string => uses !== undefined);

		expect(scalars.get("continue-on-error")).toBeUndefined();
		expect(scalars.get("timeout-minutes")).toBe("30");
		expect(envKeys).toEqual([...EXPECTED_ENV_KEYS]);
		expect(actionRefs.length).toBeGreaterThan(0);
		for (const ref of actionRefs) {
			expect(ref).toMatch(PINNED_ACTION_REF);
		}

		const deployLines = jobs.get("deploy") ?? [];
		const deployScalars = parseTopLevelScalars(deployLines, 4);
		let needsRaw = deployScalars.get("needs") ?? "";
		if (!needsRaw) {
			const headerIndex = deployLines.findIndex(
				(line) => line.text === "needs:" && line.indent === 4,
			);
			if (headerIndex !== -1) {
				const items: string[] = [];
				for (let i = headerIndex + 1; i < deployLines.length; i += 1) {
					const line = deployLines[i];
					if (!line || line.indent <= 4) {
						break;
					}
					const seq = /^-\s+(.+)$/.exec(line.text);
					if (seq?.[1] !== undefined) {
						items.push(unquote(seq[1]));
					}
				}
				needsRaw = items.join(" ");
			}
		}
		const needs = new Set(
			needsRaw
				.replaceAll("[", " ")
				.replaceAll("]", " ")
				.split(/[,;\s]+/)
				.map((item) => item.trim())
				.filter(Boolean),
		);
		expect(needs.has("verify")).toBe(true);
		expect(needs.has("e2e")).toBe(true);
	});
});

describe("Playwright e2e retries remain disabled (HU-962)", () => {
	test("keeps retries at literal 0 and not conditioned on env", () => {
		expect(playwrightConfig).toMatch(/\bretries:\s*0\b/);
		expect(playwrightConfig).not.toMatch(/retries:\s*process\.env/);
	});
});
