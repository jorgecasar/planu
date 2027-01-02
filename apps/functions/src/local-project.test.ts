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

function listTsFiles(dir: string): string[] {
	return readdirSync(join(ROOT, dir), { withFileTypes: true })
		.flatMap((entry) => {
			const rel = `${dir}/${entry.name}`;
			if (entry.isDirectory()) return listTsFiles(rel);
			return entry.isFile() && entry.name.endsWith(".ts") ? [rel] : [];
		})
		.sort();
}

function extractWorkflowJobs(workflow: string): Map<string, string> {
	const jobsStart = workflow.indexOf("\njobs:\n");
	if (jobsStart === -1) return new Map();
	const body = workflow.slice(jobsStart + "\njobs:\n".length);
	const headers = [...body.matchAll(/^ {2}([a-z0-9_-]+):\s*$/gim)];
	return new Map(
		headers.flatMap((h, i) =>
			h[1] !== undefined && h.index !== undefined
				? [[h[1], body.slice(h.index, headers[i + 1]?.index ?? body.length)]]
				: [],
		),
	);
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

describe("HU-1204 rules, e2e, Playwright and CI use demo-planu", () => {
	test("rules tests setup initializes the test environment on demo-planu", () => {
		const files = listTsFiles("apps/web/rules");
		const violations: string[] = [];
		let demoRefs = 0;

		for (const rel of files) {
			const code = stripJsComments(readText(rel));
			if (code.includes(LOCAL_PROJECT)) demoRefs += 1;
			const ids = [...code.matchAll(/\bprojectId\s*:\s*["'`]([^"'`]+)["'`]/g)];
			for (const match of ids) {
				const id = match[1] ?? "";
				if (!id.startsWith(LOCAL_PROJECT)) {
					violations.push(
						`${rel}: projectId "${id}" must start with "${LOCAL_PROJECT}"`,
					);
				}
			}
			if (
				code.includes("initializeTestEnvironment") &&
				ids.length === 0 &&
				!code.includes(LOCAL_PROJECT) &&
				!/from\s+["']\.\//.test(code)
			) {
				violations.push(`${rel}: missing demo-planu projectId`);
			}
		}

		expect(files.length).toBeGreaterThan(0);
		expect(demoRefs).toBeGreaterThan(0);
		expect(violations).toEqual([]);
	});

	test("e2e specs and helpers target demo-planu in emulator calls", () => {
		const files = listTsFiles("apps/web/e2e");
		const fixtures = stripJsComments(readText("apps/web/e2e/fixtures.ts"));
		const landingSpec = readText("apps/web/e2e-landing/landing.spec.ts");
		const violations: string[] = [];
		let demoRefs = 0;

		for (const rel of files) {
			const code = stripJsComments(readText(rel));
			if (code.includes(LOCAL_PROJECT)) demoRefs += 1;
			if (/\/projects\/planu-app\b/.test(code)) {
				violations.push(`${rel}: emulator URL targets ${PROD_PROJECT}`);
			}
			if (
				/\bplanu-app\.(?:firebasestorage\.app|firebaseapp\.com)\b/.test(code)
			) {
				violations.push(`${rel}: Firebase host targets ${PROD_PROJECT}`);
			}
			if (
				/\b(?:PROJECT|PROJECT_ID|projectId)\s*[:=]\s*["'`]planu-app["'`]/.test(
					code,
				)
			) {
				violations.push(`${rel}: project constant targets ${PROD_PROJECT}`);
			}
		}

		expect(files.length).toBeGreaterThan(0);
		expect(demoRefs).toBeGreaterThan(0);
		expect(fixtures).not.toContain(PROD_PROJECT);
		expect(violations).toEqual([]);
		expect(landingSpec).toContain("https://planu-app.web.app");
	});

	test("every Playwright config uses demo-planu for emulator env", () => {
		const configs = readdirSync(join(ROOT, "apps/web"))
			.filter((name) => /^playwright(?:\.[^.]+)?\.config\.ts$/.test(name))
			.sort()
			.map((name) => `apps/web/${name}`);
		const mainConfig = stripJsComments(
			readText("apps/web/playwright.config.ts"),
		);
		const prodRefs = configs.filter((rel) =>
			stripJsComments(readText(rel)).includes(PROD_PROJECT),
		);

		expect(configs).toContain("apps/web/playwright.config.ts");
		expect(mainConfig).toMatch(
			/VITE_FIREBASE_PROJECT_ID:\s*["'`]demo-planu["'`]/,
		);
		expect(mainConfig).toMatch(
			/VITE_FIREBASE_AUTH_DOMAIN:\s*["'`]demo-planu\.firebaseapp\.com["'`]/,
		);
		expect(mainConfig).toMatch(
			/VITE_FIREBASE_STORAGE_BUCKET:\s*["'`]demo-planu\.firebasestorage\.app["'`]/,
		);
		expect(prodRefs).toEqual([]);
	});

	test("CI emulator steps use demo-planu and only the deploy job names planu-app", () => {
		const jobs = extractWorkflowJobs(readText(".github/workflows/ci.yml"));
		const verify = stripHashComments(jobs.get("verify") ?? "");
		const e2e = stripHashComments(jobs.get("e2e") ?? "");
		const deploy = stripHashComments(jobs.get("deploy") ?? "");
		const nonDeployProdJobs = [...jobs.entries()]
			.filter(
				([name, body]) =>
					name !== "deploy" && stripHashComments(body).includes(PROD_PROJECT),
			)
			.map(([name]) => name);

		expect(verify).toMatch(
			/firebase emulators:exec[\s\S]*--project[\s=]+demo-planu\b/,
		);
		expect(verify).toMatch(
			/^\s*VITE_FIREBASE_PROJECT_ID:\s*["']?demo-planu["']?\s*$/m,
		);
		expect(e2e).toMatch(
			/firebase emulators:exec[\s\S]*--project[\s=]+demo-planu\b/,
		);
		expect(e2e).toMatch(
			/^\s*VITE_FIREBASE_PROJECT_ID:\s*["']?demo-planu["']?\s*$/m,
		);
		expect(nonDeployProdJobs).toEqual([]);
		expect(deploy).toContain(PROD_PROJECT);
		expect(deploy).toContain("https://planu-app.web.app");
	});
});
