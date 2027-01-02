/**
 * What sending a report and deleting an account share about the trail that ties
 * a report to its account (HU-1369).
 */
import { createHash } from "node:crypto";

const GITHUB_TIMEOUT_MS = 10_000;

export const ISSUES_URL =
	"https://api.github.com/repos/jorgecasar/planu-reports/issues";

/**
 * The comment older reports carry; none is written any more (HU-1501).
 * Deletion finds it by this exact text.
 */
export const accountComment = (uid: string): string => `Account: ${uid}`;

/** The `rateLimits` id of an account's daily counter, up to the day. */
export const reportLimitPrefix = (uid: string): string =>
	`report_${createHash("sha256").update(uid).digest("hex")}_`;

export interface GithubDeps {
	readonly token: string;
	readonly fetch: typeof globalThis.fetch;
}

/** `undefined` when GitHub did not answer. */
export async function callGithub(
	url: string,
	{ token, fetch }: GithubDeps,
	init: { method: string; body?: string },
): Promise<Response | undefined> {
	try {
		return await fetch(url, {
			...init,
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				"user-agent": "planu-functions",
			},
			signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
		});
	} catch {
		// The cause is dropped on purpose: it may quote the request.
		return undefined;
	}
}
