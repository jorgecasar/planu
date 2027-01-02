import type { Firestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { parseReport, type Report } from "./report-options.js";
import { callGithub, ISSUES_URL, reportLimitPrefix } from "./report-trail.js";
import { requireLiveAccount } from "./reserve-username.js";
import {
	dailyWindow,
	requireVerified,
	type ShareLinkCall,
	type ShareLinkStore,
} from "./share-link.js";

const REPORTS_PER_ACCOUNT_PER_DAY = 10;
const REPORTS_PER_DAY = 30;

const ISSUE_KINDS = {
	problem: { title: "Fallo contado desde Planu", label: "bug" },
	idea: { title: "Idea contada desde Planu", label: "enhancement" },
} as const;

export interface ReportProblemDeps {
	store: Pick<ShareLinkStore, "reserve">;
	token: string;
	fetch: typeof globalThis.fetch;
	now: Date;
	firestore: Pick<Firestore, "collection">;
}

/** The account first, so one over its limit does not spend everyone's. */
async function spendQuota(
	uid: string,
	{ store, now }: ReportProblemDeps,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const quotas = [
		[`${reportLimitPrefix(uid)}${day}`, REPORTS_PER_ACCOUNT_PER_DAY],
		[`reportAll_${day}`, REPORTS_PER_DAY],
	] as const;
	for (const [key, cap] of quotas) {
		if (!(await store.reserve(key, cap, dayEnd))) {
			throw new HttpsError("resource-exhausted", "Daily report limit reached");
		}
	}
}

/** List values and the version only: never anything the person typed. */
function toIssue(report: Report) {
	const { title, label } = ISSUE_KINDS[report.kind];
	const lines = [
		["Pantalla", report.screen],
		["Tipo de problema", report.problemType],
		["Navegador", report.browser],
		["Dispositivo", report.device],
		["Versión", report.appVersion],
		["Comentario", report.comment.trim() ? "sí" : "no"],
	];
	const body = lines
		.filter(([, value]) => value !== undefined)
		.map(([name, value]) => `${name}: ${value}`)
		.join("\n");
	return { title, body, labels: ["por-revisar", label] };
}

/** The number of the new issue, if GitHub's answer carries one. */
async function issueNumber(response: Response): Promise<number | undefined> {
	try {
		const { number } = ((await response.json()) ?? {}) as { number?: unknown };
		return Number.isSafeInteger(number) ? (number as number) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Ties the sent report to its account, which is what deletion goes by, and
 * keeps the comment. A failure is only logged: the report is sent.
 */
async function storeRecord(
	response: Response,
	uid: string,
	{ kind, comment }: Report,
	{ firestore, now }: ReportProblemDeps,
): Promise<void> {
	const number = await issueNumber(response);
	try {
		if (number === undefined) throw new Error("No issue number");
		await firestore.collection("reports").doc(String(number)).set({
			uid,
			type: kind,
			date: now,
			status: "open",
			issueNumber: number,
			comment,
		});
	} catch {
		logger.error("Report sent but its record was not stored");
	}
}

/**
 * Opens an issue in the private reports repository with the options the person
 * chose. Neither the account nor the comment is logged or sent to GitHub, and no
 * error carries the token.
 */
export async function handleReportProblem(
	{ auth, data }: ShareLinkCall,
	deps: ReportProblemDeps,
): Promise<{ ok: true }> {
	const uid = requireVerified(auth);
	const report = parseReport(data);
	await requireLiveAccount(uid);
	await spendQuota(uid, deps);
	const response = await callGithub(ISSUES_URL, deps, {
		method: "POST",
		body: JSON.stringify(toIssue(report)),
	});
	if (response?.status !== 201) {
		logger.error("Report not sent to GitHub", {
			status: response?.status ?? 0,
		});
		throw new HttpsError("unavailable", "The report could not be sent");
	}
	await storeRecord(response, uid, report, deps);
	return { ok: true };
}
