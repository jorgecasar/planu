/** Deletes the trail of a deleted account's reports (HU-1369). */
import type { Firestore } from "firebase-admin/firestore";
import {
	accountComment,
	callGithub,
	type GithubDeps,
	ISSUES_URL,
	reportLimitPrefix,
} from "./report-trail.js";

const PAGE_SIZE = 100;

export interface SweepReportsDeps {
	readonly firestore: Firestore;
	readonly token?: string;
	readonly fetch?: typeof globalThis.fetch;
}

interface Comment {
	id: number;
	body?: string;
}

export function githubFailure(method: string, response?: Response): Error {
	const status = response?.status ?? 0;
	return new Error(`GitHub ${method} failed with status ${status}`);
}

/** GitHub also answers 404 for a private repository the token cannot see. */
async function isRepositoryReachable(github: GithubDeps): Promise<boolean> {
	const response = await callGithub(`${ISSUES_URL}?per_page=1`, github, {
		method: "GET",
	});
	return response?.status === 200;
}

/** `undefined` when the issue is gone: a 410, or a 404 that can be trusted. */
async function readComments(
	url: string,
	github: GithubDeps,
): Promise<Comment[] | undefined> {
	const response = await callGithub(url, github, { method: "GET" });
	if (response?.status === 410) return undefined;
	if (response?.status === 404 && (await isRepositoryReachable(github))) {
		return undefined;
	}
	if (!response?.ok) throw githubFailure("GET", response);
	return (await response.json()) as Comment[];
}

/** A 404 means the comment is already deleted. */
async function deleteComment(id: number, github: GithubDeps): Promise<void> {
	const url = `${ISSUES_URL}/comments/${id}`;
	const response = await callGithub(url, github, { method: "DELETE" });
	if (response?.status === 404) return;
	if (!response?.ok) throw githubFailure("DELETE", response);
}

/** Every page is read before anything is deleted, so no page shifts. */
async function findAccountComments(
	issueId: string,
	body: string,
	github: GithubDeps,
): Promise<number[]> {
	const found: number[] = [];
	for (let page = 1; ; page++) {
		const url = `${ISSUES_URL}/${issueId}/comments?per_page=${PAGE_SIZE}&page=${page}`;
		const comments = await readComments(url, github);
		if (!comments) return found;
		found.push(...comments.filter((c) => c.body === body).map((c) => c.id));
		if (comments.length < PAGE_SIZE) return found;
	}
}

export async function deleteAccountComments(
	issueId: string,
	uid: string,
	github: GithubDeps,
): Promise<void> {
	const ids = await findAccountComments(issueId, accountComment(uid), github);
	for (const id of ids) {
		await deleteComment(id, github);
	}
}

/** The comment goes first and then its record, so a failed run is retried. */
async function sweepReportRecords(
	uid: string,
	{ firestore, token, fetch }: SweepReportsDeps,
): Promise<void> {
	const records = await firestore
		.collection("reports")
		.where("uid", "==", uid)
		.get();
	if (records.docs.length === 0) return;
	if (!token || !fetch) {
		throw new Error("Deleting reports needs access to GitHub");
	}
	for (const record of records.docs) {
		await deleteAccountComments(record.id, uid, { token, fetch });
		await record.ref.delete();
	}
}

/** The counters carry the day in their id, so they are matched by prefix. */
async function sweepReportLimits(
	uid: string,
	firestore: Firestore,
): Promise<void> {
	const prefix = reportLimitPrefix(uid);
	const limits = await firestore.collection("rateLimits").select().get();
	await Promise.all(
		limits.docs
			.filter((limit) => limit.id.startsWith(prefix))
			.map((limit) => limit.ref.delete()),
	);
}

export async function sweepReports(
	uid: string,
	deps: SweepReportsDeps,
): Promise<void> {
	await sweepReportLimits(uid, deps.firestore);
	await sweepReportRecords(uid, deps);
}
