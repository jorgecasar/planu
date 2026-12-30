import { describe, expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";

/** Nombres de los jobs de nivel raíz del workflow. */
function jobNames(source: string): string[] {
	const names: string[] = [];
	let inJobs = false;
	for (const rawLine of source.split(/\r?\n/)) {
		const text = rawLine.trim();
		if (text === "") continue;
		const indent = rawLine.length - rawLine.trimStart().length;
		if (indent === 0) {
			inJobs = text === "jobs:";
			continue;
		}
		if (!inJobs) continue;
		if (indent === 2 && /^[a-zA-Z0-9_-]+:\s*$/.test(text)) {
			names.push(text.replace(/:\s*$/, ""));
		}
	}
	return names;
}

/** Valores del `needs:` de un job, en línea (`needs: [a, b]`) o en bloque. */
function needsOf(source: string, job: string): string[] {
	let inJobs = false;
	let currentJob: string | null = null;
	let jobIndent = -1;
	let inNeeds = false;
	let needsIndent = -1;
	const needs: string[] = [];
	for (const rawLine of source.split(/\r?\n/)) {
		const text = rawLine.trim();
		if (text === "") continue;
		const indent = rawLine.length - rawLine.trimStart().length;
		if (indent === 0) {
			inJobs = text === "jobs:";
			currentJob = null;
			continue;
		}
		if (!inJobs) continue;
		if (indent === 2 && /^[a-zA-Z0-9_-]+:\s*$/.test(text)) {
			currentJob = text.replace(/:\s*$/, "");
			jobIndent = indent;
			inNeeds = false;
			continue;
		}
		if (!currentJob || indent <= jobIndent) continue;
		if (text.startsWith("needs:")) {
			inNeeds = currentJob === job;
			needsIndent = indent;
			if (currentJob === job) {
				const rest = text.slice("needs:".length).trim();
				if (rest.length > 0) {
					needs.push(...parseInline(rest));
					inNeeds = false;
				}
			}
			continue;
		}
		if (inNeeds && needsIndent !== -1 && indent > needsIndent) {
			const m = /^-\s+(.+)$/.exec(text);
			if (m?.[1] !== undefined) {
				needs.push(unquote(m[1].trim()));
			}
		}
	}
	return needs;
}

function parseInline(rest: string): string[] {
	return rest
		.replace(/^[[{]\s*/, "")
		.replace(/\s*[}\]]$/, "")
		.split(",")
		.map((item) => unquote(item.trim()))
		.filter(Boolean);
}

function unquote(value: string): string {
	if (
		value.length >= 2 &&
		((value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'")))
	) {
		return value.slice(1, -1);
	}
	return value;
}

const EXPECTED_JOBS = ["verify", "e2e", "functions"];

describe(".github/workflows/ci.yml: deploy espera a los tests de functions (HU-1132)", () => {
	const jobs = jobNames(ciYml);
	const needs = needsOf(ciYml, "deploy");

	test("deploy.needs incluye functions (no se despliega sin sus tests)", () => {
		expect(needs).toContain("functions");
	});

	test("deploy.needs lista verify, e2e y functions, y cada uno es un job del workflow", () => {
		for (const job of EXPECTED_JOBS) {
			expect(needs).toContain(job);
			expect(jobs).toContain(job);
		}
	});
});
