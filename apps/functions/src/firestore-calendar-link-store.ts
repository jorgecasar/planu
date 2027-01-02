import {
	type DocumentSnapshot,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import type { CalendarLinkRecord, CalendarLinkStore } from "./calendar-link.js";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";

// Only has to outlast a creation in flight.
const REVOCATION_TTL_MS = 86_400_000;

const revocationCount = (snapshot: DocumentSnapshot): number =>
	(snapshot.data()?.["count"] as number | undefined) ?? 0;

/** `calendarLinks/{uid}` over the admin SDK: the only writer. */
export function createFirestoreCalendarLinkStore(
	firestore: Firestore,
): CalendarLinkStore {
	const links = firestore.collection("calendarLinks");
	// Kept in `rateLimits`: server only, and it expires on its own.
	const revocationOf = (ownerUid: string) =>
		firestore.collection("rateLimits").doc(`calendarLinkRevoked_${ownerUid}`);
	return {
		// The same `rateLimits` counter the share links spend.
		reserve: createFirestoreShareLinkStore(firestore).reserve,
		async revocation(ownerUid) {
			return revocationCount(await revocationOf(ownerUid).get());
		},
		save(record, revocation) {
			const marker = revocationOf(record.ownerUid);
			return firestore.runTransaction(async (transaction) => {
				const current = revocationCount(await transaction.get(marker));
				if (current !== revocation) return false;
				transaction.set(links.doc(record.ownerUid), { ...record });
				return true;
			});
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
			const marker = revocationOf(ownerUid);
			return firestore.runTransaction(async (transaction) => {
				const { exists } = await transaction.get(ref);
				const count = revocationCount(await transaction.get(marker)) + 1;
				// Moved even with no link yet: one may be on its way.
				const expiresAt = Timestamp.fromMillis(Date.now() + REVOCATION_TTL_MS);
				transaction.set(marker, { count, expiresAt });
				if (exists) transaction.delete(ref);
				return exists;
			});
		},
	};
}
