/** Firestore side of `schedule-sends.ts`. */

import type { Firestore, Transaction } from "firebase-admin/firestore";
import {
	isMember,
	type PersonScope,
	type SettingsScheduleDeps,
} from "./schedule-sends.js";

/**
 * In one transaction, so someone added back meanwhile keeps their documents.
 * A deleted event has no members, so everything of it goes, share link included.
 */
const removeStaleDocs = (firestore: Firestore, eventId: string) =>
	firestore.runTransaction(async (transaction) => {
		const event = (
			await transaction.get(firestore.collection("events").doc(eventId))
		).data();
		const found = await Promise.all(
			[
				"eventReminders",
				"scheduledSends",
				"eventAttendance",
				"eventChangeNotices",
			].map((name) =>
				transaction.get(
					firestore.collection(name).where("eventId", "==", eventId),
				),
			),
		);
		for (const snapshot of found.flatMap((query) => query.docs)) {
			const userId: unknown = snapshot.data()["userId"];
			if (event && typeof userId === "string" && isMember(event, userId)) {
				continue;
			}
			transaction.delete(snapshot.ref);
		}
		// Keyed by event id (ADR 0038): the link must not outlive its event.
		if (!event) {
			transaction.delete(firestore.collection("eventShareLinks").doc(eventId));
		}
	});

/** The alerts whose moment has come; `null` moments never match. */
export async function listDueSends(firestore: Firestore, now: Date) {
	const found = await firestore
		.collection("scheduledSends")
		.where("nextSendAt", "<=", now)
		.get();
	return found.docs.map((snapshot) => snapshot.data());
}

/** With a transaction, reads and the write of one person are atomic. */
export function createFirestoreScheduleDeps(
	firestore: Firestore,
	transaction?: Transaction,
): SettingsScheduleDeps {
	const doc = (collection: string, id: string) =>
		firestore.collection(collection).doc(id);
	const read = async (collection: string, id: string) => {
		const ref = doc(collection, id);
		const snapshot = await (transaction ? transaction.get(ref) : ref.get());
		return snapshot.data();
	};
	const listRemindersBy = async (field: "eventId" | "userId", value: string) =>
		(
			await firestore
				.collection("eventReminders")
				.where(field, "==", value)
				.get()
		).docs.map((snapshot) => snapshot.data());
	// Ids only. Past events come too: skipping them needs a composite index.
	const listUserEventIds = async (userId: string) =>
		(
			await firestore
				.collection("events")
				.where("memberIds", "array-contains", userId)
				.select()
				.get()
		).docs.map((snapshot) => snapshot.id);
	return {
		getEvent: (eventId) => read("events", eventId),
		getReminder: (eventId, userId) =>
			read("eventReminders", `${eventId}_${userId}`),
		listReminders: (eventId) => listRemindersBy("eventId", eventId),
		listUserReminders: (userId) => listRemindersBy("userId", userId),
		listUserEventIds,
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
		removeStale: (eventId) => removeStaleDocs(firestore, eventId),
		now: () => new Date(),
	};
}

export const transactionScope =
	(firestore: Firestore): PersonScope =>
	(run) =>
		firestore.runTransaction((transaction) =>
			run(createFirestoreScheduleDeps(firestore, transaction)),
		);
