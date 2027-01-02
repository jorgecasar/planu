import { describe, expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";
import agentsMd from "../../../../AGENTS.md?raw";

interface YamlLine {
	readonly indent: number;
	readonly text: string;
}

interface SetupJavaStep {
	readonly job: string;
	readonly uses: string;
	readonly distribution: string | undefined;
	readonly javaVersion: string | undefined;
}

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

/** Extracts all `actions/setup-java` step configurations from a job's lines. */
function extractSetupJavaSteps(
	job: string,
	lines: readonly YamlLine[],
): SetupJavaStep[] {
	const stepsIndex = lines.findIndex((line) => line.text === "steps:");
	if (stepsIndex === -1) {
		return [];
	}
	const stepsIndent = lines[stepsIndex]?.indent ?? 0;
	const stepLines: YamlLine[] = [];
	for (let i = stepsIndex + 1; i < lines.length; i += 1) {
		const line = lines[i];
		if (!line || line.indent <= stepsIndent) {
			break;
		}
		stepLines.push(line);
	}
	const firstStepIndent = stepLines[0]?.indent;
	if (firstStepIndent === undefined) {
		return [];
	}

	const steps: YamlLine[][] = [];
	for (const line of stepLines) {
		if (line.indent === firstStepIndent && line.text.startsWith("- ")) {
			steps.push([line]);
		} else {
			steps.at(-1)?.push(line);
		}
	}

	const found: SetupJavaStep[] = [];
	for (const step of steps) {
		const usesLine = step.find((line) =>
			/^(?:-\s+)?uses:\s*actions\/setup-java\b/.test(line.text),
		);
		if (!usesLine) {
			continue;
		}
		const usesMatch = /^(?:-\s+)?uses:\s*(\S+)/.exec(usesLine.text);
		const withIndex = step.findIndex((line) => line.text === "with:");
		let distribution: string | undefined;
		let javaVersion: string | undefined;

		if (withIndex !== -1) {
			const withIndent = step[withIndex]?.indent ?? 0;
			for (let i = withIndex + 1; i < step.length; i += 1) {
				const line = step[i];
				if (!line || line.indent <= withIndent) {
					break;
				}
				const distMatch = /^distribution:\s*(.+)$/.exec(line.text);
				if (distMatch?.[1] !== undefined) {
					distribution = unquote(distMatch[1]);
				}
				const verMatch = /^java-version:\s*(.+)$/.exec(line.text);
				if (verMatch?.[1] !== undefined) {
					javaVersion = unquote(verMatch[1]);
				}
			}
		}

		found.push({
			job,
			uses: usesMatch?.[1] ?? "",
			distribution,
			javaVersion,
		});
	}

	return found;
}

/** Collects every active (non-comment) `java-version` value in the workflow. */
function collectAllJavaVersions(source: string): string[] {
	const versions: string[] = [];
	for (const rawLine of source.split(/\r?\n/)) {
		const withoutComment = stripYamlComment(rawLine).trim();
		const match = /^java-version:\s*(.+)$/.exec(withoutComment);
		if (match?.[1] !== undefined) {
			versions.push(unquote(match[1]));
		}
	}
	return versions;
}

/** Finds the paragraph in AGENTS.md that documents the Java requirement for emulators. */
function findEmulatorJavaParagraph(markdown: string): string | undefined {
	return markdown
		.split(/\r?\n\s*\r?\n/)
		.find(
			(paragraph) =>
				/npm run emulators/i.test(paragraph) && /\bJava\b/i.test(paragraph),
		);
}

describe(".github/workflows/ci.yml Java version (HU-892)", () => {
	const jobs = extractJobBlocks(ciYml);
	const setupJavaSteps = [...jobs.entries()].flatMap(([job, lines]) =>
		extractSetupJavaSteps(job, lines),
	);

	test("uses Java 25 in the verify job", () => {
		const verifySteps = setupJavaSteps.filter((step) => step.job === "verify");

		expect(verifySteps).toHaveLength(1);
		expect(verifySteps[0]?.javaVersion).toBe("25");
		expect(verifySteps[0]?.distribution).toBe("temurin");
	});

	test("uses Java 25 in the e2e job", () => {
		const e2eSteps = setupJavaSteps.filter((step) => step.job === "e2e");

		expect(e2eSteps).toHaveLength(1);
		expect(e2eSteps[0]?.javaVersion).toBe("25");
		expect(e2eSteps[0]?.distribution).toBe("temurin");
	});

	test("only configures setup-java in verify, e2e and functions with no leftover Java 21", () => {
		const jobsWithJava = setupJavaSteps.map((step) => step.job);
		const allJavaVersions = collectAllJavaVersions(ciYml);

		expect(jobsWithJava).toEqual(["verify", "e2e", "functions"]);
		expect(allJavaVersions).toEqual(["25", "25", "25"]);
	});
});

describe("AGENTS.md Java requirement (HU-892)", () => {
	test("documents Java 25 for npm run emulators and drops the old Java 21 requirement", () => {
		const javaParagraph = findEmulatorJavaParagraph(agentsMd);

		expect(javaParagraph).toBeDefined();
		expect(javaParagraph).toMatch(/\bJava\s+25\b/);
		expect(javaParagraph).not.toMatch(/necesita\s+\*{0,2}Java\s+21\b/i);
		expect(javaParagraph).not.toMatch(/version\s+before\s+21\b/i);
	});
});
