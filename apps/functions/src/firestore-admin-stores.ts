import { type Firestore, Timestamp } from "firebase-admin/firestore";
import type { AdminAiUsageDeps, UsageRow } from "./admin-ai-usage.js";
import type { AdminSetPremiumDeps } from "./admin-set-premium.js";

/** Most rows one admin read pulls: bounds cost and memory. */
export const MAX_USAGE_ROWS = 20_000;

/** `adminAudit`: append-only, written only here; clients have no access. */
export function createFirestoreAuditStore(
	firestore: Firestore,
): AdminSetPremiumDeps["audit"] {
	const audit = firestore.collection("adminAudit");
	return {
		async append(entry) {
			// `add` only: auto id, never an update or a delete from this code.
			await audit.add({ ...entry, at: Timestamp.fromDate(entry.at) });
		},
	};
}

const isCount = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

/** Reads `aiUsage` by timestamp (single-field index, no composite needed). */
export function createFirestoreUsageReader(
	firestore: Firestore,
): AdminAiUsageDeps["usage"] {
	return {
		async since(since) {
			const snapshot = await firestore
				.collection("aiUsage")
				.where("createdAt", ">=", Timestamp.fromDate(since))
				.orderBy("createdAt")
				.limit(MAX_USAGE_ROWS + 1)
				.get();
			const rows: UsageRow[] = [];
			for (const doc of snapshot.docs.slice(0, MAX_USAGE_ROWS)) {
				const data = doc.data();
				if (
					typeof data["userId"] === "string" &&
					typeof data["model"] === "string" &&
					isCount(data["promptTokenCount"]) &&
					isCount(data["candidatesTokenCount"]) &&
					isCount(data["totalTokenCount"])
				) {
					rows.push({
						userId: data["userId"],
						model: data["model"],
						promptTokenCount: data["promptTokenCount"],
						candidatesTokenCount: data["candidatesTokenCount"],
						totalTokenCount: data["totalTokenCount"],
					});
				}
			}
			return { rows, truncated: snapshot.size > MAX_USAGE_ROWS };
		},
	};
}
