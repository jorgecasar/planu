import { createHash } from "node:crypto";
import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { requireLiveAccount } from "./reserve-username.js";
import {
	dailyWindow,
	requireVerified,
	type ShareLinkCall,
	type ShareLinkStore,
} from "./share-link.js";

const REPORTS_PER_ACCOUNT_PER_DAY = 10;
const REPORTS_PER_DAY = 30;
const MAX_ANSWERS_LENGTH = 2000;
const MAX_DEVICE_FIELD_LENGTH = 512;
const GITHUB_TIMEOUT_MS = 10_000;
const ISSUES_URL =
	"https://api.github.com/repos/jorgecasar/planu-reports/issues";

/** The questions of each form, as in `.github/ISSUE_TEMPLATE`. */
const FORMS = {
	problem: {
		title: "Fallo contado desde Planu",
		label: "bug",
		required: ["action", "actual", "expected"],
		optional: [],
	},
	idea: {
		title: "Idea contada desde Planu",
		label: "enhancement",
		required: ["goal", "reason"],
		optional: ["done"],
	},
} as const;

const DEVICE_FIELDS = ["browser", "screenSize", "language"] as const;

type ReportType = keyof typeof FORMS;
type Field = [name: string, value: string];

interface Report {
	type: ReportType;
	fields: Field[];
}

export interface ReportProblemDeps {
	store: Pick<ShareLinkStore, "reserve">;
	token: string;
	fetch: typeof globalThis.fetch;
	now: Date;
}

function invalid(message: string): HttpsError {
	return new HttpsError("invalid-argument", message);
}

const asRecord = (value: unknown): Record<string, unknown> =>
	(value ?? {}) as Record<string, unknown>;

function parseAnswers(type: ReportType, data: unknown): Field[] {
	const answers = asRecord(data);
	const { required, optional } = FORMS[type];
	const fields: Field[] = [];
	for (const name of [...required, ...optional]) {
		const value = answers[name] ?? "";
		if (typeof value !== "string") throw invalid("Answers must be text");
		if (value.trim() !== "") fields.push([name, value]);
		else if ((required as readonly string[]).includes(name)) {
			throw invalid("A required answer is missing");
		}
	}
	const length = fields.reduce((total, [, value]) => total + value.length, 0);
	if (length > MAX_ANSWERS_LENGTH) throw invalid("The answers are too long");
	return fields;
}

function parseDevice(data: Record<string, unknown>): Field[] {
	return DEVICE_FIELDS.map((name) => {
		const value = data[name];
		if (typeof value !== "string" || value.length > MAX_DEVICE_FIELD_LENGTH) {
			throw invalid("Invalid device information");
		}
		return [name, value];
	});
}

/** Keeps only the known fields: anything else the client sends is dropped. */
function parseReport(data: unknown): Report {
	const request = asRecord(data);
	const { type } = request;
	if (type !== "problem" && type !== "idea") {
		throw invalid("A valid report type is required");
	}
	const answers = parseAnswers(type, request["answers"]);
	return { type, fields: [...answers, ...parseDevice(request)] };
}

/** The account first, so one over its limit does not spend everyone's. */
async function spendQuota(
	uid: string,
	{ store, now }: ReportProblemDeps,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const account = createHash("sha256").update(uid).digest("hex");
	const quotas = [
		[`report_${account}_${day}`, REPORTS_PER_ACCOUNT_PER_DAY],
		[`reportAll_${day}`, REPORTS_PER_DAY],
	] as const;
	for (const [key, cap] of quotas) {
		if (!(await store.reserve(key, cap, dayEnd))) {
			throw new HttpsError("resource-exhausted", "Daily report limit reached");
		}
	}
}

/**
 * One code block whose fence is longer than any backtick run inside, so the
 * text cannot close it and its markdown and mentions stay inert.
 */
function fenced(text: string): string {
	const runs = text.match(/`+/g) ?? [];
	const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
	const fence = "`".repeat(Math.max(3, longest + 1));
	return `${fence}text\n${text}\n${fence}`;
}

function toIssue({ type, fields }: Report) {
	const { title, label } = FORMS[type];
	const text = fields.map(([name, value]) => `${name}:\n${value}`).join("\n\n");
	return { title, body: fenced(text), labels: ["por-revisar", label] };
}

/** The status of GitHub's answer; 0 when there was none. */
async function postIssue(
	report: Report,
	{ token, fetch }: ReportProblemDeps,
): Promise<number> {
	try {
		const response = await fetch(ISSUES_URL, {
			method: "POST",
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				"user-agent": "planu-functions",
			},
			body: JSON.stringify(toIssue(report)),
			signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
		});
		return response.status;
	} catch {
		// The cause is dropped on purpose: it may quote the request.
		return 0;
	}
}

/**
 * Opens an issue in the private reports repository with what the person wrote.
 * Neither the account nor the text is logged, and no error carries the token.
 */
export async function handleReportProblem(
	{ auth, data }: ShareLinkCall,
	deps: ReportProblemDeps,
): Promise<{ ok: true }> {
	const uid = requireVerified(auth);
	const report = parseReport(data);
	await requireLiveAccount(uid);
	await spendQuota(uid, deps);
	const status = await postIssue(report, deps);
	if (status !== 201) {
		logger.error("Report not sent to GitHub", { status });
		throw new HttpsError("unavailable", "The report could not be sent");
	}
	return { ok: true };
}
