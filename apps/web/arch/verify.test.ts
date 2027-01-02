import { describe, expect, test } from "vitest";

interface CheckStep {
	name: string;
	command: string;
	args: string[];
	env?: Record<string, string>;
}

interface VerifyOptions {
	run: (step: CheckStep) => number | Promise<number>;
	changedFiles: string[];
	numstat: string;
	log: (message: string) => void;
}

interface VerifyLib {
	MAX_CHANGED_LINES: number;
	WARN_CHANGED_LINES: number;
	changedLines: (numstat: string) => number;
	planChecks: (changedFiles: string[]) => CheckStep[];
	verify: (options: VerifyOptions) => number | Promise<number>;
}

async function loadVerifyLib(
	modules: Record<string, () => Promise<VerifyLib>>,
): Promise<VerifyLib> {
	const loader = Object.values(modules)[0];
	if (!loader) {
		throw new Error("scripts/verify-lib.js not found");
	}
	return loader();
}

function stepNames(steps: CheckStep[]): string[] {
	return steps.map((step) => step.name);
}

function findStep(steps: CheckStep[], name: string): CheckStep | undefined {
	return steps.find((step) => step.name === name);
}

function hasChangedFlag(step: CheckStep | undefined): boolean {
	if (!step) return false;
	const tokens = [step.command, ...step.args];
	return (
		tokens.some(
			(token) => token === "--changed" || token.startsWith("--changed="),
		) &&
		tokens.some(
			(token) => token === "origin/main" || token.endsWith("=origin/main"),
		)
	);
}

describe("verify-lib limits", () => {
	test("exports the single source of truth for diff size limits", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		expect(lib.WARN_CHANGED_LINES).toBe(300);
		expect(lib.MAX_CHANGED_LINES).toBe(1000);
	});
});

describe("changedLines", () => {
	test("sums added and deleted lines from git diff --numstat output", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const numstat = [
			"10\t4\tapps/web/src/domain/event.ts",
			"3\t2\tapps/web/src/ui/app-shell.ts",
		].join("\n");

		expect(lib.changedLines(numstat)).toBe(19);
		expect(lib.changedLines("")).toBe(0);
	});

	test("skips lockfiles, generated files and counts binary entries as zero", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const numstat = [
			"500\t200\tpackage-lock.json",
			"120\t80\tapps/web/package-lock.json",
			"400\t100\tapps/web/src/generated/locales/en.ts",
			"-\t-\tapps/web/public/icon.png",
			"12\t5\tapps/web/src/domain/tags.ts",
		].join("\n");

		expect(lib.changedLines(numstat)).toBe(17);
	});
});

describe("planChecks", () => {
	test("web-only change runs static checks, test:arch and import-based test:web, skipping functions and rules", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const steps = lib.planChecks(["apps/web/src/domain/event.ts"]);
		const names = stepNames(steps);
		const webTest = findStep(steps, "test:web");

		expect(names).toContain("lint");
		expect(names).toContain("lint:lit");
		expect(names).toContain("typecheck");
		expect(names).toContain("test:arch");
		expect(names).toContain("test:web");
		expect(names).not.toContain("typecheck:functions");
		expect(names).not.toContain("test:functions");
		expect(names).not.toContain("test:rules");

		expect(hasChangedFlag(webTest)).toBe(true);
		expect(webTest?.env?.["TZ"]).toBe("America/Santiago");
		expect(webTest?.args.join(" ")).not.toContain("domain");
	});

	test("functions-only change runs static checks, test:arch and import-based functions checks, skipping test:web and rules", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const steps = lib.planChecks(["apps/functions/src/index.ts"]);
		const names = stepNames(steps);
		const fnTest = findStep(steps, "test:functions");

		expect(names).toContain("lint");
		expect(names).toContain("lint:lit");
		expect(names).toContain("typecheck");
		expect(names).toContain("test:arch");
		expect(names).toContain("typecheck:functions");
		expect(names).toContain("test:functions");
		expect(names).not.toContain("test:web");
		expect(names).not.toContain("test:rules");

		expect(hasChangedFlag(fnTest)).toBe(true);
		expect(fnTest?.args.join(" ")).not.toContain("apps/functions/src/index.ts");
	});

	test("changes in both web and functions plan both affected suites", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const steps = lib.planChecks([
			"apps/web/src/domain/event.ts",
			"apps/functions/src/index.ts",
		]);
		const names = stepNames(steps);

		expect(names).toContain("test:web");
		expect(names).toContain("typecheck:functions");
		expect(names).toContain("test:functions");
		expect(names).not.toContain("test:rules");
		expect(hasChangedFlag(findStep(steps, "test:web"))).toBe(true);
		expect(hasChangedFlag(findStep(steps, "test:functions"))).toBe(true);
	});

	test("docs and Markdown outside apps/ run only always-on checks", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const steps = lib.planChecks(["AGENTS.md", "docs/adr/0001-example.md"]);
		const names = stepNames(steps);

		expect(names).toContain("lint");
		expect(names).toContain("lint:lit");
		expect(names).toContain("typecheck");
		expect(names).toContain("test:arch");
		expect(names).not.toContain("test:web");
		expect(names).not.toContain("typecheck:functions");
		expect(names).not.toContain("test:functions");
		expect(names).not.toContain("test:rules");
	});

	test("apps/web/rules/ changes plan test:rules", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const steps = lib.planChecks(["apps/web/rules/firestore.test.ts"]);
		const names = stepNames(steps);

		expect(names).toContain("test:rules");
		expect(names).toContain("test:arch");
	});

	test.each([["firestore.rules"], ["storage.rules"]])(
		"%s plans test:rules and runs full web and functions suites without --changed",
		async (file) => {
			const modules = import.meta.glob<VerifyLib>(
				"../../../scripts/verify-lib.js",
			);
			expect(Object.keys(modules)).toHaveLength(1);
			const lib = await loadVerifyLib(modules);

			const steps = lib.planChecks([file]);
			const names = stepNames(steps);
			const webTest = findStep(steps, "test:web");
			const fnTest = findStep(steps, "test:functions");

			expect(names).toContain("test:rules");
			expect(names).toContain("test:web");
			expect(names).toContain("typecheck:functions");
			expect(names).toContain("test:functions");
			expect(hasChangedFlag(webTest)).toBe(false);
			expect(hasChangedFlag(fnTest)).toBe(false);
			expect(webTest?.env?.["TZ"]).toBe("America/Santiago");
		},
	);

	test.each([
		["packages/shared/index.ts"],
		["package.json"],
		["apps/web/package.json"],
		["package-lock.json"],
		["apps/web/tsconfig.json"],
		["apps/functions/tsconfig.build.json"],
		["apps/web/vite.config.ts"],
		["apps/web/vitest.arch.config.ts"],
		["biome.json"],
		["firebase.json"],
		[".github/workflows/ci.yml"],
		["scripts/verify.js"],
	])(
		"shared or config file %s runs the whole suite without --changed",
		async (file) => {
			const modules = import.meta.glob<VerifyLib>(
				"../../../scripts/verify-lib.js",
			);
			expect(Object.keys(modules)).toHaveLength(1);
			const lib = await loadVerifyLib(modules);

			const steps = lib.planChecks([file]);
			const names = stepNames(steps);
			const webTest = findStep(steps, "test:web");
			const fnTest = findStep(steps, "test:functions");

			expect(names).toContain("lint");
			expect(names).toContain("lint:lit");
			expect(names).toContain("typecheck");
			expect(names).toContain("test:arch");
			expect(names).toContain("test:web");
			expect(names).toContain("typecheck:functions");
			expect(names).toContain("test:functions");
			expect(hasChangedFlag(webTest)).toBe(false);
			expect(hasChangedFlag(fnTest)).toBe(false);
		},
	);
});

describe("verify", () => {
	test("returns 0 when all planned steps succeed and diff is within limit", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const executed: string[] = [];
		const logs: string[] = [];
		const code = await lib.verify({
			run: (step) => {
				executed.push(step.name);
				return 0;
			},
			changedFiles: ["apps/web/src/domain/event.ts"],
			numstat: "200\t100\tapps/web/src/domain/event.ts",
			log: (message) => logs.push(message),
		});

		expect(code).toBe(0);
		expect(executed).toEqual(
			stepNames(lib.planChecks(["apps/web/src/domain/event.ts"])),
		);
		expect(logs.some((line) => /warn/i.test(line))).toBe(false);
	});

	test("warns above WARN_CHANGED_LINES but still succeeds up to MAX_CHANGED_LINES", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const logs: string[] = [];
		const codeAt301 = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.ts"],
			numstat: "301\t0\tapps/web/src/domain/event.ts",
			log: (message) => logs.push(message),
		});

		const codeAt1000 = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.ts"],
			numstat: "1000\t0\tapps/web/src/domain/event.ts",
			log: () => {},
		});

		expect(codeAt301).toBe(0);
		expect(logs.some((line) => /301|warn|300/i.test(line))).toBe(true);
		expect(codeAt1000).toBe(0);
	});

	test("fails on an oversized diff above MAX_CHANGED_LINES, ignoring lockfiles and generated files", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const oversizedCode = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.ts"],
			numstat: "1001\t0\tapps/web/src/domain/event.ts",
			log: () => {},
		});

		const ignoredBulkCode = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.ts"],
			numstat: [
				"2000\t0\tpackage-lock.json",
				"1500\t0\tapps/web/src/generated/locales/en.ts",
				"10\t2\tapps/web/src/domain/event.ts",
			].join("\n"),
			log: () => {},
		});

		expect(oversizedCode).not.toBe(0);
		expect(ignoredBulkCode).toBe(0);
	});

	test.each([
		["red test", "test:web"],
		["lint error", "lint"],
		["type error", "typecheck"],
	])(
		"returns non-zero on %s and still runs every planned step",
		async (_label, failingStep) => {
			const modules = import.meta.glob<VerifyLib>(
				"../../../scripts/verify-lib.js",
			);
			expect(Object.keys(modules)).toHaveLength(1);
			const lib = await loadVerifyLib(modules);

			const changedFiles = ["apps/web/src/domain/event.ts"];
			const planned = stepNames(lib.planChecks(changedFiles));
			const executed: string[] = [];

			const code = await lib.verify({
				run: (step) => {
					executed.push(step.name);
					return step.name === failingStep ? 1 : 0;
				},
				changedFiles,
				numstat: "10\t2\tapps/web/src/domain/event.ts",
				log: () => {},
			});

			expect(code).not.toBe(0);
			expect(executed).toEqual(planned);
		},
	);
});
