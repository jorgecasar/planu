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

describe("verify diff size limit excludes test lines from failing", () => {
	test("warns and returns 0 when *.test.ts lines push total above MAX_CHANGED_LINES while non-test lines stay within limit", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const numstat = [
			"200\t0\tapps/web/src/domain/event.ts",
			"900\t0\tapps/web/src/domain/event.test.ts",
		].join("\n");
		const logs: string[] = [];

		const code = await lib.verify({
			run: () => 0,
			changedFiles: [
				"apps/web/src/domain/event.ts",
				"apps/web/src/domain/event.test.ts",
			],
			numstat,
			log: (message) => logs.push(message),
		});

		expect(lib.WARN_CHANGED_LINES).toBe(300);
		expect(lib.MAX_CHANGED_LINES).toBe(1000);
		expect(lib.changedLines(numstat)).toBe(1100);
		expect(code).toBe(0);
		expect(logs.some((line) => /warn/i.test(line))).toBe(true);
	});

	test("warns and returns 0 when *.test.js lines push total above MAX_CHANGED_LINES while non-test lines stay within limit", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const numstat = [
			"100\t0\tscripts/verify-lib.js",
			"950\t0\tscripts/verify-lib.test.js",
		].join("\n");
		const logs: string[] = [];

		const code = await lib.verify({
			run: () => 0,
			changedFiles: ["scripts/verify-lib.js", "scripts/verify-lib.test.js"],
			numstat,
			log: (message) => logs.push(message),
		});

		expect(lib.changedLines(numstat)).toBe(1050);
		expect(code).toBe(0);
		expect(logs.some((line) => /warn/i.test(line))).toBe(true);
	});

	test("warns and returns 0 when apps/web/e2e/ files push total above MAX_CHANGED_LINES while non-test lines stay within limit", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const numstat = [
			"150\t0\tapps/web/src/ui/app-shell.ts",
			"600\t0\tapps/web/e2e/events.spec.ts",
			"400\t0\tapps/web/e2e/helpers/seed.ts",
		].join("\n");
		const logs: string[] = [];

		const code = await lib.verify({
			run: () => 0,
			changedFiles: [
				"apps/web/src/ui/app-shell.ts",
				"apps/web/e2e/events.spec.ts",
				"apps/web/e2e/helpers/seed.ts",
			],
			numstat,
			log: (message) => logs.push(message),
		});

		expect(lib.changedLines(numstat)).toBe(1150);
		expect(code).toBe(0);
		expect(logs.some((line) => /warn/i.test(line))).toBe(true);
	});

	test("allows up to MAX_CHANGED_LINES non-test lines with extra test lines, and fails when non-test lines exceed MAX_CHANGED_LINES", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const logsAtLimit: string[] = [];
		const codeAtLimit = await lib.verify({
			run: () => 0,
			changedFiles: [
				"apps/web/src/domain/event.ts",
				"apps/web/src/domain/event.test.ts",
			],
			numstat: [
				"1000\t0\tapps/web/src/domain/event.ts",
				"1\t0\tapps/web/src/domain/event.test.ts",
			].join("\n"),
			log: (message) => logsAtLimit.push(message),
		});

		const codeOverLimit = await lib.verify({
			run: () => 0,
			changedFiles: [
				"apps/web/src/domain/event.ts",
				"apps/web/src/domain/event.test.ts",
			],
			numstat: [
				"1001\t0\tapps/web/src/domain/event.ts",
				"50\t0\tapps/web/src/domain/event.test.ts",
			].join("\n"),
			log: () => {},
		});

		const codeNonTestName = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/test-helpers.ts"],
			numstat: "1001\t0\tapps/web/src/domain/test-helpers.ts",
			log: () => {},
		});

		expect(codeAtLimit).toBe(0);
		expect(logsAtLimit.some((line) => /warn/i.test(line))).toBe(true);
		expect(codeOverLimit).not.toBe(0);
		expect(codeNonTestName).not.toBe(0);
	});

	test("keeps counting test-only diffs toward WARN_CHANGED_LINES without failing above MAX_CHANGED_LINES", async () => {
		const modules = import.meta.glob<VerifyLib>(
			"../../../scripts/verify-lib.js",
		);
		expect(Object.keys(modules)).toHaveLength(1);
		const lib = await loadVerifyLib(modules);

		const logsAboveWarn: string[] = [];
		const codeAboveWarn = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.test.ts"],
			numstat: "350\t0\tapps/web/src/domain/event.test.ts",
			log: (message) => logsAboveWarn.push(message),
		});

		const numstatAboveMax = "1200\t0\tapps/web/src/domain/event.test.ts";
		const logsAboveMax: string[] = [];
		const codeAboveMax = await lib.verify({
			run: () => 0,
			changedFiles: ["apps/web/src/domain/event.test.ts"],
			numstat: numstatAboveMax,
			log: (message) => logsAboveMax.push(message),
		});

		expect(codeAboveWarn).toBe(0);
		expect(logsAboveWarn.some((line) => /warn/i.test(line))).toBe(true);
		expect(lib.changedLines(numstatAboveMax)).toBe(1200);
		expect(codeAboveMax).toBe(0);
		expect(logsAboveMax.some((line) => /warn/i.test(line))).toBe(true);
	});
});
