/**
 * Runs the production smoke check (HU-1481) from the `production-smoke`
 * workflow. Reads SMOKE_BASE_URL, SMOKE_HEAD_SHA (the deployed commit),
 * GITHUB_TOKEN, GITHUB_REPOSITORY and, after a CI run, SMOKE_CI_RUN_ID. It also
 * signs in with the test account (E2E_PROD_EMAIL, E2E_PROD_PASSWORD) and looks
 * for its one plan (SMOKE_PLAN_TITLE), writing nothing.
 * No traces, screenshots or artifacts are kept: nothing can leak a credential.
 */

import { chromium } from "playwright";
import {
	didDeploySucceed,
	mergedPrsFromCommits,
	runAnonymousSmokeCheck,
	runProductionSmoke,
	runSignedInSmokeCheck,
} from "./production-smoke.js";

const WORKFLOW_FILE = "production-smoke.yml";
const TIMEOUT = 30_000;

function requireEnv(name) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing environment variable ${name}`);
	return value;
}

function createGitHub(repo, token) {
	const request = async (path, init = {}) => {
		const response = await fetch(
			`https://api.github.com/repos/${repo}${path}`,
			{
				...init,
				headers: {
					accept: "application/vnd.github+json",
					authorization: `Bearer ${token}`,
					"x-github-api-version": "2022-11-28",
				},
			},
		);
		if (!response.ok) {
			throw new Error(
				`GitHub ${init.method ?? "GET"} ${path}: ${response.status}`,
			);
		}
		return response.status === 204 ? null : response.json();
	};
	const send = (method, path, body) =>
		request(path, { method, body: JSON.stringify(body) });
	return { request, send };
}

function createIncidentClient({ request, send }) {
	return {
		listIncidents: async () => {
			const issues = await request(
				"/issues?labels=incidente&state=all&per_page=100",
			);
			return issues
				.filter((issue) => !issue.pull_request)
				.map((issue) => ({
					number: issue.number,
					state: issue.state,
					labels: issue.labels.map((label) => label.name),
					author: issue.user?.login,
					body: issue.body ?? "",
				}));
		},
		createIssue: (input) => send("POST", "/issues", input),
		reopenIssue: (number, body) =>
			send("PATCH", `/issues/${number}`, { state: "open", body }),
		closeIssue: async (number, comment) => {
			await send("POST", `/issues/${number}/comments`, { body: comment });
			await send("PATCH", `/issues/${number}`, { state: "closed" });
		},
	};
}

async function runDeployed({ request }, runId) {
	const { jobs } = await request(`/actions/runs/${runId}/jobs?per_page=100`);
	return didDeploySucceed(jobs);
}

async function shaDeployed(github, sha) {
	const { workflow_runs: runs } = await github.request(
		`/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}`,
	);
	return runs.length > 0 && runDeployed(github, runs[0].id);
}

/** A passing smoke run may have skipped: only a deployed commit is a baseline. */
async function readLastGoodSha(github) {
	const { workflow_runs: runs } = await github.request(
		`/actions/workflows/${WORKFLOW_FILE}/runs?branch=main&status=success&per_page=20`,
	);
	for (const { head_sha: sha } of runs) {
		if (await shaDeployed(github, sha)) return sha;
	}
	return null;
}

/** Pull requests merged between the last good deploy and this commit. */
async function readMergedPrs(github, headSha) {
	const lastGood = await readLastGoodSha(github);
	if (!lastGood || lastGood === headSha) return [];
	const comparison = await github.request(`/compare/${lastGood}...${headSha}`);
	return mergedPrsFromCommits(
		comparison.commits.map((commit) => commit.commit.message),
	);
}

async function signIn(page, { email, password }) {
	const panel = page.getByRole("tabpanel").filter({ hasText: "Sign in" });
	await panel.getByLabel("Email").fill(email);
	await panel.getByLabel("Password", { exact: true }).fill(password);
	await panel.getByRole("button", { name: "Sign in" }).click();
}

async function countPlans(page, title) {
	const plans = page.getByRole("heading", { name: title });
	await plans.first().waitFor({ state: "visible", timeout: TIMEOUT });
	return plans.count();
}

function wrapPage(page) {
	return {
		route: (pattern, handler) => page.route(pattern, handler),
		on: (event, listener) => page.on(event, listener),
		goto: (url) => page.goto(url, { waitUntil: "load", timeout: TIMEOUT }),
		isLandingVisible: () => visible(page.locator("h1").first()),
		isSignInVisible: () =>
			visible(page.getByRole("tab", { name: "Sign in" }).first()),
		signIn: (account) => signIn(page, account),
		countPlans: (title) => countPlans(page, title),
		close: () => page.context().close(),
	};
}

async function visible(locator) {
	try {
		await locator.waitFor({ state: "visible", timeout: TIMEOUT });
		return true;
	} catch {
		return false;
	}
}

function createDriver(browser) {
	return {
		openPage: async () => {
			const context = await browser.newContext({ locale: "en-US" });
			return wrapPage(await context.newPage());
		},
	};
}

async function fullCheck(browser, baseUrl) {
	const driver = createDriver(browser);
	const anonymous = await runAnonymousSmokeCheck({ browser: driver, baseUrl });
	if (!anonymous.ok) return anonymous;
	return runSignedInSmokeCheck({
		browser: driver,
		baseUrl,
		email: process.env.E2E_PROD_EMAIL,
		password: process.env.E2E_PROD_PASSWORD,
		planTitle: process.env.SMOKE_PLAN_TITLE,
	});
}

async function main() {
	const baseUrl = requireEnv("SMOKE_BASE_URL");
	const github = createGitHub(
		requireEnv("GITHUB_REPOSITORY"),
		requireEnv("GITHUB_TOKEN"),
	);
	const runId = process.env.SMOKE_CI_RUN_ID;
	if (runId && !(await runDeployed(github, runId))) {
		console.log("The CI run did not deploy: nothing to check.");
		return;
	}
	const mergedPrs = await readMergedPrs(github, requireEnv("SMOKE_HEAD_SHA"));
	const browser = await chromium.launch();
	try {
		const result = await runProductionSmoke({
			check: () => fullCheck(browser, baseUrl),
			client: createIncidentClient(github),
			now: new Date().toISOString(),
			mergedPrs,
		});
		console.log(
			result.ok ? "Production smoke passed." : "Production smoke failed.",
		);
		process.exitCode = result.exitCode;
	} finally {
		await browser.close();
	}
}

await main();
