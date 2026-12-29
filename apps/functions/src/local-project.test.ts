import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

/**
 * Guards the separation between the local emulator project (`demo-planu`) and
 * the production Firebase project (`planu-app`). Reads configuration files and
 * scripts as text/JSON only: never imports or executes them.
 */

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const ADR_DIR = join(ROOT, "docs/adr");
const LOCAL_PROJECT = "demo-planu";
const PROD_PROJECT = "planu-app";
const ADR_0043_PATTERN = /^0043-.+\.md$/;

function readText(relativePath: string): string {
	return readFileSync(join(ROOT, relativePath), "utf8");
}

function stripJsComments(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|[\s;])\/\/.*$/gm, "$1");
}

function stripHashComments(source: string): string {
	return source.replace(/(^|\s)#.*$/gm, "$1");
}

function extractDeployJob(workflow: string): string {
	const start = workflow.indexOf("\n  deploy:\n");
	if (start === -1) return "";
	const rest = workflow.slice(start + 1);
	const nextJob = rest.slice(1).search(/\n {2}[a-z0-9_-]+:\n/i);
	return nextJob === -1 ? rest : rest.slice(0, nextJob + 1);
}

function findAdr0043(): { name: string; content: string } | null {
	if (!existsSync(ADR_DIR)) return null;
	const matches = readdirSync(ADR_DIR)
		.filter((name) => ADR_0043_PATTERN.test(name))
		.sort();
	const name = matches[0];
	if (!name) return null;
	return { name, content: readFileSync(join(ADR_DIR, name), "utf8") };
}

describe("HU-1203 local project separation", () => {
	test(".firebaserc defaults to demo-planu while CI deploy names planu-app explicitly", () => {
		const firebaserc = JSON.parse(readText(".firebaserc")) as {
			projects?: Record<string, string>;
		};
		const deployJob = extractDeployJob(readText(".github/workflows/ci.yml"));

		expect(firebaserc.projects?.["default"]).toBe(LOCAL_PROJECT);
		expect(deployJob).toMatch(
			/firebase deploy[\s\S]*--project[\s=]+planu-app\b/,
		);
	});

	test("scripts/emulators.js runs emulators on demo-planu", () => {
		const code = stripJsComments(readText("scripts/emulators.js"));

		expect(code).toContain("--project");
		expect(code).toContain(LOCAL_PROJECT);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("scripts/seed-emulator.js targets demo-planu", () => {
		const code = stripJsComments(readText("scripts/seed-emulator.js"));

		expect(code).toContain(LOCAL_PROJECT);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("scripts/seed-landing.js targets demo-planu", () => {
		const code = stripJsComments(readText("scripts/seed-landing.js"));

		expect(code).toContain(LOCAL_PROJECT);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("docker-compose.yml configures the web service for demo-planu", () => {
		const code = stripHashComments(readText("docker-compose.yml"));

		expect(code).toMatch(
			/^\s*VITE_FIREBASE_PROJECT_ID:\s*["']?demo-planu["']?\s*$/m,
		);
		expect(code).toMatch(
			/^\s*VITE_FIREBASE_STORAGE_BUCKET:\s*["']?demo-planu\./m,
		);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("Dockerfile warms up the storage emulator on demo-planu", () => {
		const code = stripHashComments(readText("Dockerfile"));

		expect(code).toContain("--project");
		expect(code).toContain(LOCAL_PROJECT);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("docker/emulators.sh starts the emulators on demo-planu", () => {
		const code = stripHashComments(readText("docker/emulators.sh"));

		expect(code).toContain("--project");
		expect(code).toContain(LOCAL_PROJECT);
		expect(code).not.toContain(PROD_PROJECT);
	});

	test("adds ADR 0043 documenting local vs production project separation", () => {
		const adr = findAdr0043();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toContain(LOCAL_PROJECT);
		expect(adr?.content ?? "").toContain(PROD_PROJECT);
	});
});
