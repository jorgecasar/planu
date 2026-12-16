#!/usr/bin/env node

/**
 * Lighthouse (mobile) over the built landing: 5 runs per page, median of LCP,
 * CLS, TBT, accessibility and best-practices; exits 1 over the thresholds in
 * `lighthouse-landing-lib.ts`. Needs `dist/` built (`npm run build:landing`)
 * and the `lighthouse` devDependency (see docs/lighthouse-landing.md).
 *
 * Chrome: CHROME_PATH, else Playwright's chromium.
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluate, formatReport, summarize } from "./lighthouse-landing-lib.ts";

const PAGES = ["/", "/en/", "/es/"];
const RUNS = 5;
const PORT = Number(process.env.LANDING_PORT ?? 4173);
const SERVER = fileURLToPath(
	new URL("../../../scripts/serve-dist.js", import.meta.url),
);

let lighthouse;
let chromeLauncher;
try {
	({ default: lighthouse } = await import("lighthouse"));
	chromeLauncher = await import("chrome-launcher");
} catch {
	console.error(
		"lighthouse (and chrome-launcher) not found. The owner must add it: `npm i -D lighthouse` (see docs/lighthouse-landing.md).",
	);
	process.exit(2);
}

async function chromePath() {
	if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
	const { chromium } = await import("@playwright/test");
	return chromium.executablePath();
}

const server = spawn(process.execPath, [SERVER, String(PORT)], {
	stdio: "ignore",
});
const stop = () => server.kill();
process.on("exit", stop);

async function waitForServer() {
	for (let i = 0; i < 50; i++) {
		try {
			if ((await fetch(`http://localhost:${PORT}/`)).ok) return;
		} catch {}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error(`serve-dist did not answer on port ${PORT}; is dist/ built?`);
}

async function main() {
	await waitForServer();
	const chrome = await chromeLauncher.launch({
		chromePath: await chromePath(),
		chromeFlags: ["--headless=new", "--no-sandbox"],
	});
	const results = [];
	try {
		for (const page of PAGES) {
			const runs = [];
			for (let i = 0; i < RUNS; i++) {
				const result = await lighthouse(`http://localhost:${PORT}${page}`, {
					port: chrome.port,
					output: "json",
					logLevel: "error",
					onlyCategories: ["accessibility", "best-practices", "performance"],
				});
				const { audits, categories } = result.lhr;
				runs.push({
					lcp: audits["largest-contentful-paint"].numericValue,
					cls: audits["cumulative-layout-shift"].numericValue,
					tbt: audits["total-blocking-time"].numericValue,
					accessibility: categories.accessibility.score ?? 0,
					bestPractices: categories["best-practices"].score ?? 0,
				});
			}
			results.push(evaluate(page, summarize(runs)));
		}
	} finally {
		await chrome.kill();
	}
	console.log(formatReport(results, RUNS));
	return results.some((r) => r.failures.length > 0) ? 1 : 0;
}

main().then(
	(code) => {
		stop();
		process.exit(code);
	},
	(error) => {
		console.error(error);
		stop();
		process.exit(2);
	},
);
