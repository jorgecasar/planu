import type { Firestore } from "firebase-admin/firestore";
import type { ShareLinkStore } from "./share-link.js";

/** `eventShareLinks` and `rateLimits` over the admin SDK: the only writer. */
export function createFirestoreShareLinkStore(
	firestore: Firestore,
): ShareLinkStore {
	const events = firestore.collection("events");
	const links = firestore.collection("eventShareLinks");
	const limits = firestore.collection("rateLimits");
	return {
		async getEventOwner(eventId) {
			return (await events.doc(eventId).get()).data()?.["userId"];
		},
		reserve(key, cap, expiresAt) {
			const ref = limits.doc(key);
			return firestore.runTransaction(async (transaction) => {
				const snapshot = await transaction.get(ref);
				const count = (snapshot.data()?.["count"] as number | undefined) ?? 0;
				if (count >= cap) return false;
				transaction.set(ref, { count: count + 1, expiresAt });
				return true;
			});
		},
		async save(record) {
			await links.doc(record.eventId).set({ ...record });
		},
		async find(eventId) {
			const data = (await links.doc(eventId).get()).data();
			if (!data) return undefined;
			return {
				createdAt: data["createdAt"].toDate(),
				expiresAt: data["expiresAt"].toDate(),
			};
		},
		remove(eventId) {
			const ref = links.doc(eventId);
			return firestore.runTransaction(async (transaction) => {
				if (!(await transaction.get(ref)).exists) return false;
				transaction.delete(ref);
				return true;
			});
		},
	};
}
