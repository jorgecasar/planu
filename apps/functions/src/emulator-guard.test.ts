import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const GUARD_MODULE: string = "./emulator-guard.js";
const EMULATORS_CONFIG_MODULE: string = "../vitest.emulators.config.ts";
const FUNCTIONS_ROOT = resolve(import.meta.dirname, "..");
const SRC_ROOT = import.meta.dirname;

const EMULATOR_ENV_KEYS = [
	"FIRESTORE_EMULATOR_HOST",
	"FIREBASE_STORAGE_EMULATOR_HOST",
] as const;

type EmulatorEnvKey = (typeof EMULATOR_ENV_KEYS)[number];

interface VitestConfigShape {
	test?: {
		include?: string[];
		setupFiles?: string | string[];
	};
}

function findEmulatorTestFiles(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...findEmulatorTestFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".emulator.test.ts")) {
			found.push(fullPath);
		}
	}
	return found.sort();
}

function normalizeSetupFiles(
	setupFiles: string | string[] | undefined,
): string[] {
	if (!setupFiles) return [];
	const list = Array.isArray(setupFiles) ? setupFiles : [setupFiles];
	return list.map((entry) => resolve(FUNCTIONS_ROOT, entry));
}

describe("emulator guard", () => {
	let savedEnv: Record<EmulatorEnvKey, string | undefined>;

	beforeEach(() => {
		savedEnv = {
			FIRESTORE_EMULATOR_HOST: process.env["FIRESTORE_EMULATOR_HOST"],
			FIREBASE_STORAGE_EMULATOR_HOST:
				process.env["FIREBASE_STORAGE_EMULATOR_HOST"],
		};
		vi.resetModules();
	});

	afterEach(() => {
		for (const key of EMULATOR_ENV_KEYS) {
			const original = savedEnv[key];
			if (original === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = original;
			}
		}
	});

	it("refuses to load when FIRESTORE_EMULATOR_HOST is missing", async () => {
		delete process.env["FIRESTORE_EMULATOR_HOST"];
		process.env["FIREBASE_STORAGE_EMULATOR_HOST"] = "127.0.0.1:9199";

		await expect(import(GUARD_MODULE)).rejects.toThrow(
			/FIRESTORE_EMULATOR_HOST/,
		);
	});

	it("refuses to load when FIREBASE_STORAGE_EMULATOR_HOST is missing", async () => {
		process.env["FIRESTORE_EMULATOR_HOST"] = "127.0.0.1:8080";
		delete process.env["FIREBASE_STORAGE_EMULATOR_HOST"];

		await expect(import(GUARD_MODULE)).rejects.toThrow(
			/FIREBASE_STORAGE_EMULATOR_HOST/,
		);
	});

	it("refuses to load when both emulator host env vars are missing", async () => {
		delete process.env["FIRESTORE_EMULATOR_HOST"];
		delete process.env["FIREBASE_STORAGE_EMULATOR_HOST"];

		await expect(import(GUARD_MODULE)).rejects.toThrow(
			/FIRESTORE_EMULATOR_HOST/,
		);
	});

	it("refuses to load when FIRESTORE_EMULATOR_HOST is blank", async () => {
		process.env["FIRESTORE_EMULATOR_HOST"] = "   ";
		process.env["FIREBASE_STORAGE_EMULATOR_HOST"] = "127.0.0.1:9199";

		await expect(import(GUARD_MODULE)).rejects.toThrow(
			/FIRESTORE_EMULATOR_HOST/,
		);
	});

	it("refuses to load when FIREBASE_STORAGE_EMULATOR_HOST is blank", async () => {
		process.env["FIRESTORE_EMULATOR_HOST"] = "127.0.0.1:8080";
		process.env["FIREBASE_STORAGE_EMULATOR_HOST"] = "   ";

		await expect(import(GUARD_MODULE)).rejects.toThrow(
			/FIREBASE_STORAGE_EMULATOR_HOST/,
		);
	});

	it("loads cleanly when both emulator host env vars are set", async () => {
		process.env["FIRESTORE_EMULATOR_HOST"] = "127.0.0.1:8080";
		process.env["FIREBASE_STORAGE_EMULATOR_HOST"] = "127.0.0.1:9199";

		await expect(import(GUARD_MODULE)).resolves.toBeDefined();
	});

	it("is wired into vitest.emulators.config.ts setupFiles for all *.emulator.test.ts", async () => {
		const mod = (await import(EMULATORS_CONFIG_MODULE)) as {
			default?: VitestConfigShape;
		};
		const config = mod.default;

		expect(config?.test?.include).toContain("src/**/*.emulator.test.ts");
		expect(normalizeSetupFiles(config?.test?.setupFiles)).toContain(
			resolve(SRC_ROOT, "emulator-guard.ts"),
		);
	});

	it("every *.emulator.test.ts uses a demo-planu project id and never references planu-app", () => {
		const files = findEmulatorTestFiles(SRC_ROOT);
		expect(files.length).toBeGreaterThan(0);

		const violations: string[] = [];
		for (const filePath of files) {
			const rel = relative(FUNCTIONS_ROOT, filePath);
			const content = readFileSync(filePath, "utf8");

			if (content.includes("planu-app")) {
				violations.push(`${rel}: references production project id "planu-app"`);
			}

			const projectIds = [
				...content.matchAll(/projectId\s*:\s*["'`]([^"'`]+)["'`]/g),
			].map((match) => match[1] ?? "");

			if (projectIds.length === 0) {
				violations.push(`${rel}: missing explicit demo-planu projectId`);
			}

			for (const id of projectIds) {
				if (!id.startsWith("demo-planu")) {
					violations.push(
						`${rel}: projectId "${id}" must start with "demo-planu"`,
					);
				}
			}

			const storageBuckets = [
				...content.matchAll(/storageBucket\s*:\s*["'`]([^"'`]+)["'`]/g),
			].map((match) => match[1] ?? "");

			for (const bucket of storageBuckets) {
				if (!bucket.startsWith("demo-planu")) {
					violations.push(
						`${rel}: storageBucket "${bucket}" must start with "demo-planu"`,
					);
				}
			}
		}

		expect(violations).toEqual([]);
	});
});
