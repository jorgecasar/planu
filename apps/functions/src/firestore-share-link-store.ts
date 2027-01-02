import {
	type DocumentReference,
	type Firestore,
	Timestamp,
	type Transaction,
} from "firebase-admin/firestore";
import {
	type JoinOutcome,
	LINK_ROLE,
	type PublicSnapshot,
	type Quota,
	type ShareLinkRecord,
	type ShareLinkStore,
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

/** `memberIds` holds the owner too; the same cap `firestore.rules` enforces. */
const MAX_MEMBERS = 21;

type Membership = { memberIds: string[]; roles: Record<string, string> };

function membershipOf(event: Record<string, unknown>): Membership {
	const { memberIds, roles } = event;
	return {
		memberIds: Array.isArray(memberIds) ? (memberIds as string[]) : [],
		roles: (roles ?? {}) as Record<string, string>,
	};
}

/** Decides without writing: an existing role, a refusal, or join. */
function joinDecision(
	event: Record<string, unknown>,
	uid: string,
	removed: boolean,
): JoinOutcome | "join" {
	if (event["userId"] === uid) return { role: "owner" };
	const { memberIds, roles } = membershipOf(event);
	// Never re-added: a member listed without a role is not duplicated.
	if (memberIds.includes(uid)) return { role: roles[uid] ?? LINK_ROLE };
	if (removed) return "removed";
	if (memberIds.length >= MAX_MEMBERS) return "full";
	return "join";
}

/**
 * With `now`, a counter expired by then counts as empty: TTL deletion lags
 * behind. Keys that carry their own window do not need it.
 */
function usedCount(
	data: Record<string, unknown> | undefined,
	now: Date | undefined,
): number {
	const expiresAt = data?.["expiresAt"] as Timestamp | undefined;
	if (now && expiresAt && expiresAt.toMillis() <= now.getTime()) return 0;
	return (data?.["count"] as number | undefined) ?? 0;
}

/** Counts one use of the quota; false, writing nothing, when it is spent. */
async function spend(
	transaction: Transaction,
	ref: DocumentReference,
	{ cap, expiresAt }: Omit<Quota, "key">,
	now?: Date,
): Promise<boolean> {
	const snapshot = await transaction.get(ref);
	const count = usedCount(snapshot.data(), now);
	if (count >= cap) return false;
	transaction.set(ref, {
		count: count + 1,
		expiresAt: Timestamp.fromDate(expiresAt),
	});
	return true;
}

/** `eventShareLinks` and `rateLimits` over the admin SDK: the only writer. */
export function createFirestoreShareLinkStore(
	firestore: Firestore,
): ShareLinkStore {
	const events = firestore.collection("events");
	const links = firestore.collection("eventShareLinks");
	const limits = firestore.collection("rateLimits");
	const invites = firestore.collection("eventInvites");
	return {
		async getEventOwner(eventId) {
			return (await events.doc(eventId).get()).data()?.["userId"];
		},
		async getEventSummary(eventId) {
			return toSummary((await events.doc(eventId).get()).data() ?? {});
		},
		reserve(key, cap, expiresAt, now) {
			const ref = limits.doc(key);
			return firestore.runTransaction((transaction) =>
				spend(transaction, ref, { cap, expiresAt }, now),
			);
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
		join(eventId, uid, quota) {
			const eventRef = events.doc(eventId);
			const inviteRef = invites.doc(`${eventId}_${uid}`);
			return firestore.runTransaction(async (transaction) => {
				const event = (await transaction.get(eventRef)).data();
				if (!event) return "missing-event";
				const invite = (await transaction.get(inviteRef)).data();
				const removed = invite?.["status"] === "removed";
				const decision = joinDecision(event, uid, removed);
				if (typeof decision === "string" && decision !== "join") {
					return decision;
				}
				// The last read: every write of the transaction comes after it.
				const counter = limits.doc(quota.key);
				if (!(await spend(transaction, counter, quota))) return "limit";
				if (decision !== "join") return decision;
				const { memberIds, roles } = membershipOf(event);
				transaction.update(eventRef, {
					memberIds: [...memberIds, uid],
					roles: { ...roles, [uid]: LINK_ROLE },
					updatedBy: uid,
				});
				return { role: LINK_ROLE };
			});
		},
	};
}
