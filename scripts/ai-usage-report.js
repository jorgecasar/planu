/**
 * AI usage report from the `aiUsage` collection (ADR 0021, 0024): generations,
 * tokens and ESTIMATED cost (USD) per user by day, week and month, plus two
 * optional what-ifs. Read-only. Prints a short hash of each uid, never the
 * uid or an email; anonymised rows are grouped as "deleted accounts".
 *
 *   export PLANU_ACCESS_TOKEN=$(gcloud auth print-access-token)
 *   node scripts/ai-usage-report.js
 *   node scripts/ai-usage-report.js --free 5 --period month --price 4
 *
 *   --free N --period day|week|month   N free generations per user and period
 *   --price P                          monthly subscription of P USD
 *
 * No defaults: a what-if only runs when its flags are given. Needs Node >= 24
 * (it loads the price table, which is TypeScript).
 */
import {
	formatReport,
	parseArgs,
	parseDocument,
} from "./ai-usage-report-lib.js";

const PROJECT = "planu-app";
const DATABASE = "planu";
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DATABASE}/documents/aiUsage`;

let options;
try {
	options = parseArgs(process.argv.slice(2));
} catch (error) {
	console.error(error.message);
	console.error(
		"Usage: node scripts/ai-usage-report.js [--free N --period day|week|month] [--price P]",
	);
	process.exit(2);
}

const token = process.env.PLANU_ACCESS_TOKEN;
if (!token) {
	console.error(
		"Set PLANU_ACCESS_TOKEN=$(gcloud auth print-access-token) first.",
	);
	process.exit(2);
}

const rows = [];
let skipped = 0;
let pageToken;
do {
	const url = new URL(BASE);
	url.searchParams.set("pageSize", "300");
	if (pageToken) url.searchParams.set("pageToken", pageToken);
	const response = await fetch(url, {
		headers: {
			authorization: `Bearer ${token}`,
			"x-goog-user-project": PROJECT,
		},
	});
	if (!response.ok) {
		console.error(`Firestore answered ${response.status}`);
		process.exit(1);
	}
	const page = await response.json();
	for (const doc of page.documents ?? []) {
		const row = parseDocument(doc);
		if (row) rows.push(row);
		else skipped += 1;
	}
	pageToken = page.nextPageToken;
} while (pageToken);

console.log(formatReport(rows, options));
if (skipped > 0)
	console.log(`${skipped} documents could not be read and were skipped.`);
