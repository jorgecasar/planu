import {
	type DocumentData,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";
import type { InviteInput, InviteStore } from "./invite-by-username.js";

/** The cap `isValidInvite` in `firestore.rules` puts on the copied texts. */
const MAX_TEXT_LENGTH = 200;

const cap = (value: unknown): string =>
	typeof value === "string" ? value.slice(0, MAX_TEXT_LENGTH) : "";

/** As `eventDetailsOf` in the web sharing adapter. */
function eventDetailsOf(event: DocumentData): DocumentData {
	const raw: unknown = event["location"];
	const location = cap(typeof raw === "string" ? raw.trim() : "");
	return {
		eventStartDate: event["startDate"] ?? null,
		eventEndDate: event["endDate"] ?? null,
		eventAllDay: typeof event["allDay"] === "boolean" ? event["allDay"] : true,
		...(location ? { eventLocation: location } : {}),
	};
}

/** Membership alone: an invitation record does not grant access. */
function hasAccess(event: DocumentData, uid: string): boolean {
	const members: unknown = event["memberIds"];
	return Array.isArray(members) && members.includes(uid);
}

/** The whole document: overwriting drops whatever an older one carried. */
function inviteDocument(
	input: InviteInput,
	event: DocumentData,
	existing: DocumentData | undefined,
): DocumentData {
	const { eventId, inviteeUid, invitedBy, invitedByName, role, now } = input;
	const createdAt =
		existing?.["status"] === "pending"
			? existing["createdAt"]
			: Timestamp.fromDate(now);
	return {
		eventId,
		eventTitle: cap(event["title"]),
		inviteeUid,
		invitedBy,
		invitedByName: cap(invitedByName),
		role,
		status: "pending",
		createdAt,
		decidedAt: null,
		...eventDetailsOf(event),
	};
}

/** `usernames`, `eventInvites`, email offers and `rateLimits`, admin SDK. */
export function createFirestoreInviteStore(firestore: Firestore): InviteStore {
	const events = firestore.collection("events");
	const invites = firestore.collection("eventInvites");
	const usernames = firestore.collection("usernames");
	const emailOffers = firestore.collection("eventInvitesByEmail");
	// Same counter documents as the share links, so the same adapter.
	const { reserve } = createFirestoreShareLinkStore(firestore);
	return {
		reserve,
		async findOwner(username) {
			const data = (await usernames.doc(username).get()).data();
			if (!data || data["releasedAt"]) return null;
			return (data["ownerUid"] as string | null) ?? null;
		},
		invite(input) {
			const { eventId, invitedBy, inviteeUid, inviteeEmailHash } = input;
			const inviteRef = invites.doc(`${eventId}_${inviteeUid}`);
			return firestore.runTransaction(async (transaction) => {
				const event = (await transaction.get(events.doc(eventId))).data();
				if (!event || event["userId"] !== invitedBy) return "not-owner";
				const existing = (await transaction.get(inviteRef)).data();
				if (hasAccess(event, inviteeUid)) return "has-access";
				transaction.set(inviteRef, inviteDocument(input, event, existing));
				if (inviteeEmailHash) {
					transaction.delete(emailOffers.doc(`${eventId}_${inviteeEmailHash}`));
				}
				return "invited";
			});
		},
	};
}
