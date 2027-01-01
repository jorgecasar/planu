/**
 * Closes the reports whose private issue was closed and forgets them twelve
 * months later (HU-1359). No uid is logged.
 */
import type {
	Firestore,
	QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { callGithub, type GithubDeps, ISSUES_URL } from "./report-trail.js";
import { deleteAccountComments, githubFailure } from "./sweep-reports.js";

const RETENTION_MONTHS = 12;

const STATUS_BY_REASON = new Map<unknown, string>([
	["completed", "resolved"],
	["not_planned", "discarded"],
]);

export interface ReportOutcomesDeps extends GithubDeps {
	readonly firestore: Firestore;
	readonly now: Date;
}

interface Outcome {
	status: string;
	closedAt: Date;
}

interface Issue {
	state?: unknown;
	state_reason?: unknown;
	closed_at?: unknown;
}

function toOutcome(issue: Issue): Outcome | undefined {
	const status = STATUS_BY_REASON.get(issue.state_reason);
	if (issue.state !== "closed" || !status) return undefined;
	const closedAt = new Date(String(issue.closed_at));
	if (Number.isNaN(closedAt.getTime())) {
		throw new Error("GitHub sent no valid closing date");
	}
	return { status, closedAt };
}

/** A gone issue will never be closed: discarding it lets it expire. */
async function readOutcome(
	issueId: string,
	deps: ReportOutcomesDeps,
): Promise<Outcome | undefined> {
	const url = `${ISSUES_URL}/${issueId}`;
	const response = await callGithub(url, deps, { method: "GET" });
	if (response?.status === 410) {
		return { status: "discarded", closedAt: deps.now };
	}
	if (!response?.ok) throw githubFailure("GET", response);
	return toOutcome((await response.json()) as Issue);
}

async function closeReport(
	report: QueryDocumentSnapshot,
	deps: ReportOutcomesDeps,
): Promise<void> {
	const outcome = await readOutcome(report.id, deps);
	if (outcome) await report.ref.update({ ...outcome });
}

/** The comment goes first and then its record, so a failed run is retried. */
async function forgetReport(
	report: QueryDocumentSnapshot,
	deps: ReportOutcomesDeps,
): Promise<void> {
	await deleteAccountComments(report.id, String(report.get("uid")), deps);
	await report.ref.delete();
}

/** One report's failure must not stop the others. */
async function forEachReport(
	reports: QueryDocumentSnapshot[],
	action: (report: QueryDocumentSnapshot) => Promise<void>,
): Promise<void> {
	for (const report of reports) {
		try {
			await action(report);
		} catch (error) {
			logger.error("Report left for the next run", {
				report: report.id,
				error: String(error),
			});
		}
	}
}

/** The same day a year before; February 29 falls back to February 28. */
function retentionCutoff(now: Date): Date {
	const cutoff = new Date(now);
	cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
	if (cutoff.getUTCMonth() !== now.getUTCMonth()) cutoff.setUTCDate(0);
	return cutoff;
}

/** Firestore reads a stored date back as a `Timestamp`. */
function isExpired(report: QueryDocumentSnapshot, cutoff: Date): boolean {
	const closedAt = report.get("closedAt") as Date | { toDate: () => Date };
	const date = closedAt instanceof Date ? closedAt : closedAt.toDate();
	return date <= cutoff;
}

export async function updateReportOutcomes(
	deps: ReportOutcomesDeps,
): Promise<void> {
	const reports = deps.firestore.collection("reports");
	const open = await reports.where("status", "==", "open").get();
	await forEachReport(open.docs, (report) => closeReport(report, deps));
	const closed = await reports
		.where("status", "in", [...STATUS_BY_REASON.values()])
		.get();
	const cutoff = retentionCutoff(deps.now);
	const expired = closed.docs.filter((report) => isExpired(report, cutoff));
	await forEachReport(expired, (report) => forgetReport(report, deps));
}
