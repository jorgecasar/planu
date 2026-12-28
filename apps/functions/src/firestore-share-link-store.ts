import { type Firestore, Timestamp } from "firebase-admin/firestore";
import type {
	PublicSnapshot,
	ShareLinkRecord,
	ShareLinkStore,
} from "./share-link.js";

/** Picks what the preview may show; absent values are left out. */
function toSummary({
	title,
	startDate,
	endDate,
}: Record<string, unknown>): Omit<PublicSnapshot, "ownerName"> {
	return {
		...(typeof title === "string" ? { title } : {}),
		...(startDate instanceof Timestamp
			? { startsAt: startDate.toDate().toISOString() }
			: {}),
		...(endDate instanceof Timestamp
			? { endsAt: endDate.toDate().toISOString() }
			: {}),
	};
}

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
		async getEventSummary(eventId) {
			return toSummary((await events.doc(eventId).get()).data() ?? {});
		},
		reserve(key, cap, expiresAt) {
			const ref = limits.doc(key);
			return firestore.runTransaction(async (transaction) => {
				const snapshot = await transaction.get(ref);
				const count = (snapshot.data()?.["count"] as number | undefined) ?? 0;
				if (count >= cap) return false;
				transaction.set(ref, {
					count: count + 1,
					expiresAt: Timestamp.fromDate(expiresAt),
				});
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
				...(data as ShareLinkRecord),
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
