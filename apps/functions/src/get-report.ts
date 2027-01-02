/**
 * Reads one report, comment included (HU-1506). Only its sender or a live admin
 * gets it; for anyone else it does not exist.
 */
import type { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import {
	type CallerAuth,
	type ClaimsLookup,
	requireAdmin,
} from "./admin-guard.js";

export interface GetReportDeps {
	readonly firestore: Pick<Firestore, "collection">;
	readonly getClaims: ClaimsLookup;
}

export interface ReportView {
	issueNumber: number;
	uid: string;
	comment: string;
	type: string;
	status: string;
}

/** One error for a missing report and a foreign one, so neither is revealed. */
function notFound(): HttpsError {
	return new HttpsError("not-found", "Report not available");
}

function parseIssueNumber(data: unknown): number {
	const value = (data as { issueNumber?: unknown } | null | undefined)
		?.issueNumber;
	if (!Number.isSafeInteger(value) || (value as number) <= 0) {
		throw new HttpsError("invalid-argument", "Invalid issue number");
	}
	return value as number;
}

/** A refusal reads as "not found"; any other failure stays a failure. */
async function requireReader(
	auth: CallerAuth,
	senderUid: unknown,
	getClaims: ClaimsLookup,
): Promise<void> {
	if (auth.uid === senderUid) return;
	try {
		await requireAdmin(auth, getClaims);
	} catch (error) {
		throw error instanceof HttpsError ? notFound() : error;
	}
}

export async function handleGetReport(
	{ auth, data }: { auth?: CallerAuth | undefined; data: unknown },
	{ firestore, getClaims }: GetReportDeps,
): Promise<ReportView> {
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");
	const issueNumber = parseIssueNumber(data);
	const snapshot = await firestore
		.collection("reports")
		.doc(String(issueNumber))
		.get();
	const record = snapshot.data();
	if (!record) throw notFound();
	await requireReader(auth, record["uid"], getClaims);
	// Reports sent before HU-1506 carry no comment.
	const { uid, type, status, comment = "" } = record;
	return { issueNumber, uid, comment, type, status };
}
