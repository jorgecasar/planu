/**
 * When each person was last told that a plan changed (HU-1316), in
 * `eventChangeNotices/{eventId}_{uid}`. Server only: no rule opens it.
 */

import type { Firestore } from "firebase-admin/firestore";
import { toDate } from "./schedule-sends.js";

const HOUR_MS = 60 * 60 * 1000;

export function createChangeNoticeStore(firestore: Firestore, now: () => Date) {
	const ref = (eventId: string, userId: string) =>
		firestore.collection("eventChangeNotices").doc(`${eventId}_${userId}`);
	const isRecent = (value: unknown): boolean => {
		const sentAt = toDate(value)?.getTime();
		return sentAt !== undefined && now().getTime() - sentAt < HOUR_MS;
	};
	return {
		wasNotifiedWithinHour: async (eventId: string, userId: string) =>
			isRecent((await ref(eventId, userId).get()).data()?.["sentAt"]),
		/** Checks again inside the transaction: two changes may run at once. */
		markNotified: (eventId: string, userId: string) =>
			firestore.runTransaction(async (transaction) => {
				const notice = ref(eventId, userId);
				const found = await transaction.get(notice);
				if (isRecent(found.data()?.["sentAt"])) return false;
				transaction.set(notice, { eventId, userId, sentAt: now() });
				return true;
			}),
	};
}
