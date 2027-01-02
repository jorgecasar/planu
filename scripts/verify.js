/**
 * `npm run verify`: the checks the diff against origin/main needs, run before
 * `kj review`. The rules live in `verify-lib.js`.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verify } from "./verify-lib.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const git = (...args) =>
	execFileSync("git", ["-c", "core.quotePath=false", ...args], {
		cwd: ROOT,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});

const lines = (output, separator = "\n") =>
	output.split(separator).filter(Boolean);

// `git diff` leaves untracked files out, and they are part of the change too.
function untrackedNumstat(path) {
	const content = readFileSync(join(ROOT, path), "utf8");
	if (content.includes("\0")) return `-\t-\t${path}`;
	const added = content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
	return `${content ? added : 0}\t0\t${path}`;
}

function readDiff() {
	const base = git("merge-base", "origin/main", "HEAD").trim();
	const untracked = lines(
		git("ls-files", "--others", "--exclude-standard", "-z"),
		"\0",
	);
	return {
		changedFiles: [
			...lines(git("diff", "--name-only", "--no-renames", base)),
			...untracked,
		],
		numstat: [
			...lines(git("diff", "--numstat", base)),
			...untracked.map(untrackedNumstat),
		].join("\n"),
	};
}

function run({ name, command, args, env }) {
	console.log(`\n> verify: ${name}`);
	const { status, error } = spawnSync(command, args, {
		cwd: ROOT,
		stdio: "inherit",
		env: { ...process.env, ...env },
	});
	if (error) console.error(error.message);
	return status ?? 1;
}

process.exitCode = await verify({ run, ...readDiff(), log: console.log });
