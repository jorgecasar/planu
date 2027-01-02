/**
 * Logic of `npm run verify` (HU-1486): which checks a diff needs and whether it
 * is small enough to review. Pure on purpose: `verify.js` does the git and
 * process work.
 */

import { SUITE_TIME_ZONE } from "../apps/web/suite-time-zone.ts";

export const MAX_CHANGED_LINES = 1000;
export const WARN_CHANGED_LINES = 300;

const BASE = "origin/main";
const WEB = "apps/web/";
const FUNCTIONS = "apps/functions/";
const UNCOUNTED = [/(^|\/)package-lock\.json$/, /^apps\/web\/src\/generated\//];

// Test lines count for the warning, not for the limit.
const TESTS = [/\.test\.[jt]s$/, /^apps\/web\/e2e\//];

// Files that can change the result of tests no import leads to.
const SHARED = [
	/(^|\/)package(-lock)?\.json$/,
	/(^|\/)tsconfig[^/]*\.json$/,
	/(^|\/)vite(st)?\.[^/]*config\.[^/]+$/,
	// Root modules of a workspace are loaded by its build configuration.
	/^apps\/(web|functions)\/[^/]+\.[jt]s$/,
];
const RULES = ["firestore.rules", "storage.rules"];

/** Added plus deleted lines of `git diff --numstat`; binary "-" counts 0. */
export function changedLines(numstat) {
	return numstat
		.split("\n")
		.map((line) => line.split("\t"))
		.filter(([, , path]) => path && !UNCOUNTED.some((re) => re.test(path)))
		.reduce(
			(total, [added, deleted]) =>
				total + (Number(added) || 0) + (Number(deleted) || 0),
			0,
		);
}

// numstat writes a rename as "old => new" or "dir/{old => new}/file".
const newPath = (path) =>
	path.replace(/\{[^{}]* => ([^{}]*)\}/, "$1").replace(/^.* => /, "");

function isTestLine(line) {
	const [, , path = ""] = line.split("\t");
	return TESTS.some((re) => re.test(newPath(path)));
}

const nonTestNumstat = (numstat) =>
	numstat
		.split("\n")
		.filter((line) => !isTestLine(line))
		.join("\n");

/** Whether a change to this file can break tests in any workspace. */
export function needsEverything(file) {
	if (SHARED.some((re) => re.test(file))) return true;
	if (file.startsWith(WEB) || file.startsWith(FUNCTIONS)) return false;
	return !(file.endsWith(".md") || file.startsWith("docs/"));
}

const npmRun = (name, ...options) => ({
	name,
	command: "npm",
	args: ["run", name, ...options],
});

function workspaceTest(name, workspace, everything, env) {
	const changed = everything ? [] : ["--", "--changed", BASE];
	return {
		name,
		command: "npm",
		args: ["run", "test", "--workspace", workspace, ...changed],
		...(env && { env }),
	};
}

const typecheckFunctions = () => ({
	name: "typecheck:functions",
	command: "npm",
	args: ["run", "typecheck", "--workspace", "@planu/functions"],
});

// Same emulators as CI; a `demo-` project never reaches real Firebase.
const rulesTest = () => ({
	name: "test:rules",
	command: "npx",
	args: [
		"firebase",
		"emulators:exec",
		"--project",
		"demo-planu",
		"--only",
		"auth,firestore,storage",
		"npm run test:rules",
	],
});

/** The steps a set of changed files needs, in execution order. */
export function planChecks(changedFiles) {
	const everything = changedFiles.some(needsEverything);
	const touches = (prefix) =>
		everything || changedFiles.some((file) => file.startsWith(prefix));
	const rules =
		touches(`${WEB}rules/`) ||
		changedFiles.some((file) => RULES.includes(file));

	const steps = ["lint", "lint:lit", "typecheck", "test:arch"].map((name) =>
		npmRun(name),
	);
	if (touches(WEB)) {
		const env = { TZ: SUITE_TIME_ZONE };
		steps.push(workspaceTest("test:web", "@planu/web", everything, env));
	}
	if (touches(FUNCTIONS)) {
		steps.push(
			typecheckFunctions(),
			workspaceTest("test:functions", "@planu/functions", everything),
		);
	}
	if (rules) steps.push(rulesTest());
	return steps;
}

async function failedSteps(run, steps) {
	const failed = [];
	for (const step of steps) {
		if ((await run(step)) !== 0) failed.push(step.name);
	}
	return failed;
}

/** Runs every planned step, even after a failure. Returns the exit code. */
export async function verify({ run, changedFiles, numstat, log }) {
	const failed = await failedSteps(run, planChecks(changedFiles));
	const lines = changedLines(numstat);
	const limited = changedLines(nonTestNumstat(numstat));
	const oversized = limited > MAX_CHANGED_LINES;

	if (oversized) {
		log(
			`Diff too large: ${limited} non test lines, limit ${MAX_CHANGED_LINES}.`,
		);
	} else if (lines > WARN_CHANGED_LINES) {
		log(
			`Warning: ${lines} changed lines, above ${WARN_CHANGED_LINES}. Consider splitting.`,
		);
	}
	if (failed.length > 0) log(`Failed checks: ${failed.join(", ")}.`);
	return failed.length === 0 && !oversized ? 0 : 1;
}
