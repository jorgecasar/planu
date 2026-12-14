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
		reserve(userId, slots) {
			const refs = slots.map((slot) => quota.doc(`${userId}_${slot.key}`));
			return firestore.runTransaction(async (transaction) => {
				const snapshots = await Promise.all(
					refs.map((ref) => transaction.get(ref)),
				);
				const counts = snapshots.map(
					(snapshot) => (snapshot.data()?.["count"] as number | undefined) ?? 0,
				);
				// All windows or none: a refusal takes nothing from any of them.
				const full = slots.findIndex((slot, i) => (counts[i] ?? 0) >= slot.cap);
				if (full >= 0) return slots[full]?.window;
				refs.forEach((ref, i) => {
					transaction.set(ref, {
						userId,
						key: slots[i]?.key,
						count: (counts[i] ?? 0) + 1,
					});
				});
				return undefined;
			});
		},
		async release(userId, slots) {
			const refs = slots.map((slot) => quota.doc(`${userId}_${slot.key}`));
			await firestore.runTransaction(async (transaction) => {
				const snapshots = await Promise.all(
					refs.map((ref) => transaction.get(ref)),
				);
				snapshots.forEach((snapshot, i) => {
					const count = (snapshot.data()?.["count"] as number | undefined) ?? 0;
					const ref = refs[i];
					if (ref && count > 0) transaction.update(ref, { count: count - 1 });
				});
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
