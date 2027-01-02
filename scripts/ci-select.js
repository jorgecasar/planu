/**
 * Prints the suites a CI run needs as GitHub outputs (`>> "$GITHUB_OUTPUT"`).
 * Reads GITHUB_EVENT_NAME and GITHUB_BASE_REF; a pull request needs the base
 * branch fetched. The rules live in `ci-select-lib.js`.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { selectCi } from "./ci-select-lib.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function readChangedFiles(base) {
	if (!base || !/^[\w./-]+$/.test(base)) {
		throw new Error(`Invalid GITHUB_BASE_REF: "${base ?? ""}"`);
	}
	const diff = execFileSync(
		"git",
		["diff", "--name-only", "--no-renames", "-z", `origin/${base}...HEAD`],
		{ cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
	);
	return diff.split("\0").filter(Boolean);
}

const event = process.env.GITHUB_EVENT_NAME;
const changedFiles =
	event === "pull_request" ? readChangedFiles(process.env.GITHUB_BASE_REF) : [];
const selection = selectCi({ event, changedFiles });

for (const [key, value] of Object.entries(selection)) {
	// Spec names are space-separated, ready to pass to Playwright.
	console.log(`${key}=${Array.isArray(value) ? value.join(" ") : value}`);
}
