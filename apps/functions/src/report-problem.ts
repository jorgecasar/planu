import type { Firestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import {
	accountComment,
	callGithub,
	ISSUES_URL,
	reportLimitPrefix,
} from "./report-trail.js";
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
	firestore: Pick<Firestore, "collection">;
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

/** The number of the new issue, if GitHub's answer carries one. */
async function issueNumber(response: Response): Promise<number | undefined> {
	try {
		const { number } = asRecord(await response.json());
		return Number.isSafeInteger(number) ? (number as number) : undefined;
	} catch {
		return undefined;
	}
}

async function storeRecord(
	number: number,
	uid: string,
	type: ReportType,
	{ firestore, now }: ReportProblemDeps,
): Promise<boolean> {
	try {
		await firestore
			.collection("reports")
			.doc(String(number))
			.set({ uid, type, date: now, status: "open" });
		return true;
	} catch {
		return false;
	}
}

/**
 * Ties the sent report to its account: the record first, which is what deletion
 * goes by, then the comment. A failure is only logged: the report is sent.
 */
async function leaveTrail(
	response: Response,
	uid: string,
	type: ReportType,
	deps: ReportProblemDeps,
): Promise<void> {
	const number = await issueNumber(response);
	if (number === undefined || !(await storeRecord(number, uid, type, deps))) {
		logger.error("Report sent but its record was not stored");
		return;
	}
	const comment = await callGithub(`${ISSUES_URL}/${number}/comments`, deps, {
		method: "POST",
		body: JSON.stringify({ body: accountComment(uid) }),
	});
	if (comment?.status !== 201) {
		logger.error("Report sent but its account comment was not", {
			status: comment?.status ?? 0,
		});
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
	await leaveTrail(response, uid, report.type, deps);
	return { ok: true };
}
