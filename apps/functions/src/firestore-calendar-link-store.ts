import type { Firestore } from "firebase-admin/firestore";
import type { CalendarLinkRecord, CalendarLinkStore } from "./calendar-link.js";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";

/** `calendarLinks/{uid}` over the admin SDK: the only writer. */
export function createFirestoreCalendarLinkStore(
	firestore: Firestore,
): CalendarLinkStore {
	const links = firestore.collection("calendarLinks");
	return {
		// The same `rateLimits` counter the share links spend.
		reserve: createFirestoreShareLinkStore(firestore).reserve,
		async save(record) {
			await links.doc(record.ownerUid).set({ ...record });
		},
		async find(ownerUid) {
			const data = (await links.doc(ownerUid).get()).data();
			if (!data) return undefined;
			return {
				...(data as CalendarLinkRecord),
				createdAt: data["createdAt"].toDate(),
				expiresAt: data["expiresAt"].toDate(),
			};
		},
		remove(ownerUid) {
			const ref = links.doc(ownerUid);
			return firestore.runTransaction(async (transaction) => {
				if (!(await transaction.get(ref)).exists) return false;
				transaction.delete(ref);
				return true;
			});
		},
	};
}
