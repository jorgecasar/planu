import { describe, expect, test } from "vitest";

const MODULE = "../../../../scripts/ci-select-lib.js";

interface CiSelection {
	web: "all" | "changed" | "none";
	functions: boolean;
	lighthouse: boolean;
	e2e: string[] | "all";
	coverage: boolean;
}

interface CiSelectModule {
	selectCi: (input: { event: string; changedFiles: string[] }) => CiSelection;
}

async function loadSelectCiModule(): Promise<
	Partial<CiSelectModule> & { rejected?: string }
> {
	return import(/* @vite-ignore */ MODULE)
		.then((mod) => mod as CiSelectModule)
		.catch((error: unknown) => ({
			rejected: error instanceof Error ? error.name : String(error),
		}));
}

const FULL_RUN: CiSelection = {
	web: "all",
	functions: true,
	lighthouse: true,
	e2e: "all",
	coverage: true,
};

const EMPTY_RUN: CiSelection = {
	web: "none",
	functions: false,
	lighthouse: false,
	e2e: [],
	coverage: false,
};

describe("selectCi (HU-1488)", () => {
	test("pull request with a mapped profile change runs changed web tests and profile e2e specs", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/profile/profile-view.ts"],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(false);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("profile.spec.ts");
	});

	test("pull request with a mapped inbox change runs changed web tests and inbox e2e specs", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/inbox/inbox-page.ts"],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(false);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("inbox.spec.ts");
	});

	test("pull request with a mapped sharing change runs changed web tests and sharing e2e specs", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/sharing/access-list.ts"],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(false);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("sharing.spec.ts");
	});

	test("pull request touching multiple mapped areas merges and deduplicates e2e specs", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: [
				"apps/web/src/ui/profile/profile-view.ts",
				"apps/web/src/ui/profile/username-form.ts",
				"apps/web/src/ui/inbox/inbox-page.ts",
			],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(false);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("profile.spec.ts");
		expect(result.e2e).toContain("inbox.spec.ts");
		if (Array.isArray(result.e2e)) {
			expect(new Set(result.e2e).size).toBe(result.e2e.length);
			// A stable list: the workflow passes it to Playwright as written.
			expect(result.e2e).toEqual(
				[...result.e2e].sort((a, b) => a.localeCompare(b)),
			);
		}
	});

	test("pull request with an unmapped web path runs all e2e specs and changed web tests", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/unmapped-area/widget.ts"],
		});

		expect(result).toEqual({
			web: "changed",
			functions: false,
			lighthouse: false,
			e2e: "all",
			coverage: false,
		});
	});

	test("pull request changing landing source runs lighthouse and changed web tests, skipping functions", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/landing/landing.ts"],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(false);
		expect(result.lighthouse).toBe(true);
		expect(result.coverage).toBe(false);
	});

	test("pull request changing landing static assets runs lighthouse and skips functions", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/public/assets/landing/hero.webp"],
		});

		expect(result.lighthouse).toBe(true);
		expect(result.functions).toBe(false);
		expect(result.coverage).toBe(false);
	});

	// Functions tests import or read domain files to keep their copies in step.
	test.each([
		"apps/web/src/domain/ai-pricing.ts",
		"apps/web/src/domain/effective-end.ts",
		"apps/web/src/domain/event-period.ts",
		"apps/web/src/domain/suggested-info.ts",
	])("a change in %s also runs the functions tests", async (file) => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		expect(
			selectCi({ event: "pull_request", changedFiles: [file] }).functions,
		).toBe(true);
	});

	test("pull request with functions-only change runs functions tests and e2e specs that call functions", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["apps/functions/src/share-link.ts"],
		});

		expect(result.web).toBe("none");
		expect(result.functions).toBe(true);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("share-link.spec.ts");
		expect(result.e2e).toContain("share-preview.spec.ts");
	});

	test("pull request changing both a mapped web area and functions combines their selections", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: [
				"apps/web/src/ui/profile/profile-view.ts",
				"apps/functions/src/share-link.ts",
			],
		});

		expect(result.web).toBe("changed");
		expect(result.functions).toBe(true);
		expect(result.lighthouse).toBe(false);
		expect(result.coverage).toBe(false);
		expect(Array.isArray(result.e2e)).toBe(true);
		expect(result.e2e).toContain("profile.spec.ts");
		expect(result.e2e).toContain("share-link.spec.ts");
		expect(result.e2e).toContain("share-preview.spec.ts");
	});

	test("pull request with docs and Markdown only skips all suites", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: ["AGENTS.md", "docs/adr/0001-example.md"],
		});

		expect(result).toEqual(EMPTY_RUN);
	});

	test.each([
		["package.json"],
		["package-lock.json"],
		["apps/web/package.json"],
		["apps/web/tsconfig.json"],
		["apps/web/vite.config.ts"],
		["biome.json"],
		["firebase.json"],
		["firestore.rules"],
		["storage.rules"],
		[".github/workflows/ci.yml"],
		["scripts/verify-lib.js"],
		["scripts/build-landing.js"],
		["packages/shared/index.ts"],
		["apps/web/app-check-key.ts"],
	])(
		"pull request touching shared, config, rules, workflow or script file %s runs everything",
		async (file) => {
			const mod = await loadSelectCiModule();
			expect(mod).toHaveProperty("selectCi");
			const { selectCi } = mod as CiSelectModule;

			const result = selectCi({
				event: "pull_request",
				changedFiles: [file],
			});

			expect(result).toEqual(FULL_RUN);
		},
	);

	test("pull request with an empty diff runs everything when in doubt", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const result = selectCi({
			event: "pull_request",
			changedFiles: [],
		});

		expect(result).toEqual(FULL_RUN);
	});

	test.each([
		["docs only", ["AGENTS.md"]],
		["single web area", ["apps/web/src/ui/profile/profile-view.ts"]],
		["empty diff", []],
	])(
		"push event always runs everything before deploy (%s)",
		async (_label, changedFiles) => {
			const mod = await loadSelectCiModule();
			expect(mod).toHaveProperty("selectCi");
			const { selectCi } = mod as CiSelectModule;

			const result = selectCi({
				event: "push",
				changedFiles,
			});

			expect(result).toEqual(FULL_RUN);
		},
	);

	test("coverage freshness runs only with the full web run", async () => {
		const mod = await loadSelectCiModule();
		expect(mod).toHaveProperty("selectCi");
		const { selectCi } = mod as CiSelectModule;

		const full = selectCi({
			event: "pull_request",
			changedFiles: ["package.json"],
		});
		const changed = selectCi({
			event: "pull_request",
			changedFiles: ["apps/web/src/ui/profile/profile-view.ts"],
		});
		const none = selectCi({
			event: "pull_request",
			changedFiles: ["AGENTS.md"],
		});

		expect(full.web).toBe("all");
		expect(full.coverage).toBe(true);
		expect(changed.web).toBe("changed");
		expect(changed.coverage).toBe(false);
		expect(none.web).toBe("none");
		expect(none.coverage).toBe(false);
	});
});
