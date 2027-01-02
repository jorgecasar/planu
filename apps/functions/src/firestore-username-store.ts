import {
	type CollectionReference,
	type DocumentData,
	type Firestore,
	Timestamp,
	type Transaction,
} from "firebase-admin/firestore";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";
import {
	decideClaim,
	type UsernameRecord,
	type UsernameStore,
} from "./reserve-username.js";

function toRecord(data: DocumentData | undefined): UsernameRecord | undefined {
	if (!data) return undefined;
	const releasedAt = data["releasedAt"] as Timestamp | null;
	return {
		ownerUid: data["ownerUid"] as string | null,
		releasedAt: releasedAt?.toDate() ?? null,
		releasedBy: data["releasedBy"] as string | null,
	};
}

/** When the latest of these released names was left. */
function latestReleasedAt(docs: { data(): DocumentData }[]): Date | undefined {
	const times = docs.flatMap(
		(doc) => toRecord(doc.data())?.releasedAt?.getTime() ?? [],
	);
	return times.length > 0 ? new Date(Math.max(...times)) : undefined;
}

/** Releases every name `uid` holds. It reads, so call it before any write. */
async function releaseHeld(
	transaction: Transaction,
	usernames: CollectionReference,
	uid: string,
	now: Date,
): Promise<void> {
	const held = await transaction.get(usernames.where("ownerUid", "==", uid));
	// A null owner keeps a later claim from restarting the hold.
	for (const previous of held.docs) {
		transaction.update(previous.ref, {
			ownerUid: null,
			releasedAt: Timestamp.fromDate(now),
			releasedBy: uid,
		});
	}
}

/** `usernames`, `userProfiles.username` and `rateLimits` over the admin SDK. */
export function createFirestoreUsernameStore(
	firestore: Firestore,
): UsernameStore {
	const usernames = firestore.collection("usernames");
	const profiles = firestore.collection("userProfiles");
	// Same counter documents as the share links, so the same adapter.
	const { reserve } = createFirestoreShareLinkStore(firestore);
	return {
		reserve,
		claim(uid, username, now) {
			const ref = usernames.doc(username);
			return firestore.runTransaction(async (transaction) => {
				const existing = toRecord((await transaction.get(ref)).data());
				// Only a former owner needs to know which name they left last.
				const left =
					existing?.releasedBy === uid
						? await transaction.get(usernames.where("releasedBy", "==", uid))
						: undefined;
				const lastLeft = latestReleasedAt(left?.docs ?? []);
				const outcome = decideClaim(existing, uid, now, lastLeft);
				if (outcome === "taken") return outcome;
				if (outcome === "claimed") {
					await releaseHeld(transaction, usernames, uid, now);
					transaction.set(ref, {
						ownerUid: uid,
						releasedAt: null,
						releasedBy: null,
					});
				}
				// Also when unchanged: it repairs a profile missing the field.
				transaction.set(profiles.doc(uid), { username }, { merge: true });
				return outcome;
			});
		},
	};
}
