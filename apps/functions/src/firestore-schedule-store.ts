/** Firestore side of `schedule-sends.ts`. */

import type { Firestore, Transaction } from "firebase-admin/firestore";
import type { PersonScope, ScheduleDeps } from "./schedule-sends.js";

/** With a transaction, reads and the write of one person are atomic. */
export function createFirestoreScheduleDeps(
	firestore: Firestore,
	transaction?: Transaction,
): ScheduleDeps {
	const doc = (collection: string, id: string) =>
		firestore.collection(collection).doc(id);
	const read = async (collection: string, id: string) => {
		const ref = doc(collection, id);
		const snapshot = await (transaction ? transaction.get(ref) : ref.get());
		return snapshot.data();
	};
	return {
		getEvent: (eventId) => read("events", eventId),
		getReminder: (eventId, userId) =>
			read("eventReminders", `${eventId}_${userId}`),
		listReminders: async (eventId) =>
			(
				await firestore
					.collection("eventReminders")
					.where("eventId", "==", eventId)
					.get()
			).docs.map((snapshot) => snapshot.data()),
		getSettings: (userId) => read("notificationSettings", userId),
		getSend: (sendId) => read("scheduledSends", sendId),
		saveSend: async (sendId, send) => {
			const ref = doc("scheduledSends", sendId);
			if (transaction) transaction.set(ref, send);
			else await ref.set(send);
		},
		deleteSend: async (sendId) => {
			const ref = doc("scheduledSends", sendId);
			if (transaction) transaction.delete(ref);
			else await ref.delete();
		},
		now: () => new Date(),
	};
}

export const transactionScope =
	(firestore: Firestore): PersonScope =>
	(run) =>
		firestore.runTransaction((transaction) =>
			run(createFirestoreScheduleDeps(firestore, transaction)),
		);
