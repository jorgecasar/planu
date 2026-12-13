import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { UsageStore } from "./generate-with-cloud-ai.js";

/**
 * `aiUsage` and `aiQuota` over the admin SDK: the only writer, clients have no
 * access (ADR 0021). Usage records get auto ids, never the uid in the id: the
 * sweep on account deletion could not anonymise them otherwise.
 */
export function createFirestoreUsageStore(firestore: Firestore): UsageStore {
	const usage = firestore.collection("aiUsage");
	const quota = firestore.collection("aiQuota");
	return {
		reserve(userId, day, cap) {
			const ref = quota.doc(`${userId}_${day}`);
			return firestore.runTransaction(async (transaction) => {
				const snapshot = await transaction.get(ref);
				const count = (snapshot.data()?.["count"] as number | undefined) ?? 0;
				if (count >= cap) return false;
				transaction.set(ref, { userId, day, count: count + 1 });
				return true;
			});
		},
		async release(userId, day) {
			const ref = quota.doc(`${userId}_${day}`);
			await firestore.runTransaction(async (transaction) => {
				const snapshot = await transaction.get(ref);
				const count = (snapshot.data()?.["count"] as number | undefined) ?? 0;
				if (count > 0) transaction.update(ref, { count: count - 1 });
			});
		},
		async record(record) {
			await usage.add({
				...record,
				createdAt: FieldValue.serverTimestamp(),
				source: "in_cloud",
			});
		},
	};
}
