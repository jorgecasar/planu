/**
 * Production smoke check after each deploy (HU-1481). Pure on purpose: the
 * browser and GitHub come in as drivers, so the unit tests fake them and
 * `production-smoke-run.js` wires Playwright and the GitHub API.
 */

const INCIDENT_LABEL = "incidente";
const INCIDENT_TITLE = "Producción: la comprobación tras publicar falla";

// A card is ours only with this marker and this author: nobody else's is touched.
const CARD_MARKER = "<!-- production-smoke:HU-1481 -->";
const CARD_AUTHOR = "github-actions[bot]";

// Hosts that would count a robot as a real person: error reports and analytics.
const TRACKING_HOSTS = [
	/(^|\.)sentry\.io$/,
	/(^|\.)google-analytics\.com$/,
	/(^|\.)googletagmanager\.com$/,
	/(^|\.)analytics\.google\.com$/,
	/^firebaselogging(-pa)?\.googleapis\.com$/,
];

/** @param {URL} url */
export function isTrackingUrl(url) {
	return TRACKING_HOSTS.some((host) => host.test(url.hostname));
}

/**
 * Firestore writes, refused so the signed-in check cannot change data. Reads
 * (`Listen`, `runQuery`, `batchGet`) go through.
 * @param {URL} url
 */
export function isFirestoreWriteUrl(url) {
	return (
		url.hostname === "firestore.googleapis.com" &&
		/(:commit|:batchWrite|\.Firestore\/Write\/channel)$/.test(url.pathname)
	);
}

/** @returns {string[]} */
export function incidenteLabels() {
	return ["prio:1", INCIDENT_LABEL];
}

/**
 * Runs `task` until it resolves or `maxAttempts` is spent; rethrows the last error.
 * @template T
 * @param {() => Promise<T>} task
 * @param {{ maxAttempts?: number }} [options]
 * @returns {Promise<T>}
 */
export async function retry(task, { maxAttempts = 2 } = {}) {
	let lastError;
	for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
		try {
			return await task();
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError;
}

/**
 * @param {{ goto: (url: string) => Promise<{ ok: () => boolean } | null> }} page
 * @param {string} url
 */
async function visit(page, url) {
	const response = await page.goto(url);
	if (response && !response.ok()) throw new Error(`${url} did not load`);
}

/**
 * One attempt: landing and sign-in screen render, no uncaught error.
 * Throws with the reason when something is wrong.
 * @param {{ openPage: () => Promise<any> }} browser
 * @param {string} baseUrl
 */
async function checkOnce(browser, baseUrl) {
	const page = await browser.openPage();
	/** @type {string[]} */
	const errors = [];
	try {
		await page.route(isTrackingUrl, (route) => route.abort());
		page.on("pageerror", (error) => errors.push(error.message));
		await visit(page, new URL("/", baseUrl).href);
		if (!(await page.isLandingVisible()))
			throw new Error("landing not visible");
		await visit(page, new URL("/app/login", baseUrl).href);
		if (!(await page.isSignInVisible())) throw new Error("sign-in not visible");
		if (errors.length > 0) throw new Error(`uncaught error: ${errors[0]}`);
	} finally {
		await page.close();
	}
}

/**
 * Anonymous check: creates no data and needs no secret. A failure is retried
 * before it counts.
 * @param {{ browser?: { openPage: () => Promise<any> }, baseUrl?: string, maxAttempts?: number }} [options]
 * @returns {Promise<{ ok: boolean, attempts: number, reason?: string }>}
 */
export async function runAnonymousSmokeCheck(options = {}) {
	const { browser, baseUrl, maxAttempts = 2 } = options;
	if (!browser) throw new Error("A browser driver is required");
	if (!baseUrl) throw new Error("A base URL is required");
	let reason = "";
	for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
		try {
			await checkOnce(browser, baseUrl);
			return { ok: true, attempts: attempt };
		} catch (error) {
			reason = error instanceof Error ? error.message : String(error);
		}
	}
	return { ok: false, attempts: maxAttempts, reason };
}

/**
 * Signs in with the test account and expects its one plan, writing nothing.
 * @param {{ openPage: () => Promise<any> }} browser
 * @param {string} baseUrl
 * @param {{ email: string, password: string, planTitle: string }} account
 */
async function signInOnce(browser, baseUrl, account) {
	const page = await browser.openPage();
	try {
		await page.route(isTrackingUrl, (route) => route.abort());
		await page.route(isFirestoreWriteUrl, (route) => route.abort());
		await visit(page, new URL("/app/login", baseUrl).href);
		await page.signIn(account);
		const count = await page.countPlans(account.planTitle);
		if (count !== 1) throw new Error(`expected one plan, saw ${count}`);
	} finally {
		await page.close();
	}
}

/**
 * Fails, never skips, when the account is not fully configured.
 * @param {{ browser?: { openPage: () => Promise<any> }, baseUrl?: string, email?: string, password?: string, planTitle?: string, maxAttempts?: number }} [options]
 * @returns {Promise<{ ok: boolean, attempts: number, reason?: string }>}
 */
export async function runSignedInSmokeCheck(options = {}) {
	const { browser, baseUrl, email, password, planTitle } = options;
	const { maxAttempts = 2 } = options;
	if (!email || !password || !planTitle) {
		const reason = "signed-in check is not configured";
		return { ok: false, attempts: 0, reason };
	}
	let attempts = 0;
	const attempt = () => {
		attempts += 1;
		return signInOnce(browser, baseUrl, { email, password, planTitle });
	};
	try {
		await retry(attempt, { maxAttempts });
		return { ok: true, attempts };
	} catch {
		// No error text: it goes into a public issue and could echo an input.
		return { ok: false, attempts, reason: "signed-in check failed" };
	}
}

// Outside text in a public card: as code, so it cannot mention or inject.
const asCode = (text) => `\`${text.replace(/[`\r\n]+/g, " ")}\``;

/**
 * The «Incidente» block of the coordination issue, with the pull requests
 * merged since the last good deploy as candidate causes.
 * @param {{ detectedAt: string, mergedPrs: readonly { number: number, title: string }[], reason?: string }} input
 */
export function buildIncidenteBody({ detectedAt, mergedPrs, reason }) {
	const causes = mergedPrs.map((pr) => `#${pr.number}`).join(", ");
	const candidates = mergedPrs.map(
		(pr) => `- #${pr.number} ${asCode(pr.title)}`,
	);
	return [
		CARD_MARKER,
		"## Incidente",
		`- Causa: ${causes || "sin PR fusionadas desde el último despliegue bueno"}`,
		`- Detectado: ${detectedAt}`,
		"- Arreglo: #",
		"",
		"### PR fusionadas desde el último despliegue bueno",
		...(candidates.length > 0 ? candidates : ["- ninguna"]),
		...(reason ? ["", `Fallo: ${asCode(reason)}`] : []),
	].join("\n");
}

/** @param {{ open: boolean, ok: boolean }} input */
export function shouldCloseIncident({ open, ok }) {
	return open && ok;
}

const isOwnCard = (issue) =>
	issue.labels.includes(INCIDENT_LABEL) &&
	issue.author === CARD_AUTHOR &&
	Boolean(issue.body?.includes(CARD_MARKER));

/**
 * Creates, reopens, keeps or closes the one incident card. Never a duplicate:
 * a closed card is reopened instead of opening another.
 * @param {{ ok: boolean, now: string, reason?: string, mergedPrs: readonly { number: number, title: string }[], client: any }} input
 * @returns {Promise<{ action: "created" | "reopened" | "kept" | "closed" | "noop", issueNumber?: number }>}
 */
export async function syncIncidentCard({ ok, now, reason, mergedPrs, client }) {
	const incidents = (await client.listIncidents()).filter(isOwnCard);
	const open = incidents.find((issue) => issue.state === "open");
	if (shouldCloseIncident({ open: Boolean(open), ok })) {
		await client.closeIssue(open.number, `Resuelto: ${now}`);
		return { action: "closed", issueNumber: open.number };
	}
	if (ok) return { action: "noop" };
	if (open) return { action: "kept", issueNumber: open.number };
	const body = buildIncidenteBody({ detectedAt: now, mergedPrs, reason });
	const latest = incidents.toSorted((a, b) => b.number - a.number)[0];
	if (latest) {
		await client.reopenIssue(latest.number, body);
		return { action: "reopened", issueNumber: latest.number };
	}
	const created = await client.createIssue({
		title: INCIDENT_TITLE,
		body,
		labels: incidenteLabels(),
	});
	return { action: "created", issueNumber: created.number };
}

/**
 * Runs the check, syncs the card and gives the process exit code.
 * @param {{ check: () => Promise<{ ok: boolean, attempts: number, reason?: string }>, client: any, now: string, mergedPrs: readonly { number: number, title: string }[] }} options
 */
export async function runProductionSmoke({ check, client, now, mergedPrs }) {
	const result = await check();
	await syncIncidentCard({
		ok: result.ok,
		now,
		reason: result.reason,
		mergedPrs,
		client,
	});
	return { ok: result.ok, exitCode: result.ok ? 0 : 1 };
}

/**
 * Whether the `deploy` job of a CI run published.
 * @param {readonly { name: string, conclusion: string | null }[]} jobs
 */
export function didDeploySucceed(jobs) {
	return jobs.some(
		(job) => job.name === "deploy" && job.conclusion === "success",
	);
}

/**
 * Pull requests from squash-merge commit titles: `feat: thing (#123)`.
 * @param {readonly string[]} messages
 * @returns {{ number: number, title: string }[]}
 */
export function mergedPrsFromCommits(messages) {
	return messages.flatMap((message) => {
		const title = message.split("\n")[0] ?? "";
		const match = /\(#(\d+)\)\s*$/.exec(title);
		return match ? [{ number: Number(match[1]), title }] : [];
	});
}
