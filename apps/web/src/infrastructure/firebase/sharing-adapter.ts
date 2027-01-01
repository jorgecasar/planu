/**
 * `SharingPort` adapter: the one file, along with its test, that knows
 * inviting, listing and managing an event's people touches Firestore.
 * `UsernamePort` lives here too: it reads the same `userProfiles` copy. So does
 * `CalendarLinkPort`, which shares the way of calling a function.
 *
 * Moved here from the user directory and invitations modules, which used to
 * call Firestore directly (they now live in `firestore-schema/`) — see
 * docs/adr/0007-client-side-user-directory.md for why a client-side
 * directory exists at all.
 */

import type { FirebaseApp } from "firebase/app";
import {
	arrayUnion,
	collection,
	deleteDoc,
	doc,
	type Firestore,
	getDoc,
	getDocs,
	onSnapshot,
	query,
	runTransaction,
	serverTimestamp,
	setDoc,
	Timestamp,
	updateDoc,
	where,
	writeBatch,
} from "firebase/firestore";
import {
	CalendarLinkDailyLimitError,
	type CalendarLinkPort,
	type CalendarLinkStatus,
	type CreatedCalendarLink,
} from "../../application/ports/calendar-link.js";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	CreatedShareLink,
	DecidedInvite,
	DirectoryEntry,
	EmailOfferSummary,
	InviteOffer,
	PendingInviteSummary,
	PublicProfile,
	ReceivedInvite,
	ShareLinkStatus,
	SharingPort,
	UsernameInvite,
} from "../../application/ports/sharing.js";
import type {
	UsernameClaim,
	UsernamePort,
} from "../../application/ports/username.js";
import {
	isOfferExpired,
	offerExpiresAt,
} from "../../domain/email-offer-expiry.js";
import type { EventRole } from "../../domain/event.js";
import type { InviteEventDetails } from "../../domain/invite-event-details.js";
import { buildShareUrl } from "../../domain/share-link-url.js";
import { APP_CHECK_SITE_KEY } from "../config.js";
import {
	INVITES_COLLECTION,
	inviteId,
	inviteTombstone,
} from "../firestore-schema/invitations.js";
import { writtenBy } from "../firestore-schema/updated-by.js";
import {
	DIRECTORY_COLLECTION,
	emailHash,
	PENDING_INVITES_BY_EMAIL_COLLECTION,
	PROFILES_COLLECTION,
} from "../firestore-schema/user-directory.js";
import { startAppCheck } from "./app-check.js";

/** Same region as the functions (`apps/functions/src/region.ts`). */
const FUNCTIONS_REGION = "europe-west1";

/**
 * Calls a function that enforces App Check. Like the cloud AI adapter: the SDK
 * loads on first use, and App Check is awaited first.
 */
async function callFunction<Result>(
	app: FirebaseApp,
	name: string,
	data:
		| { eventId: string; token?: string }
		| { username: string }
		| { eventId: string; username: string; role: EventRole }
		| Record<string, never>,
): Promise<Result> {
	await startAppCheck(app, APP_CHECK_SITE_KEY);
	const { getFunctions, httpsCallable } = await import("firebase/functions");
	const call = httpsCallable<typeof data, Result>(
		getFunctions(app, FUNCTIONS_REGION),
		name,
	);
	return (await call(data)).data;
}

/** The function names the secret `token`. */
function toCreatedShareLink(
	eventId: string,
	data: { token?: string; value?: string; expiresAt: string },
): CreatedShareLink {
	const { token, expiresAt } = data;
	// The callable returns the bare token; what gets shared is the address.
	const value = token
		? buildShareUrl(window.location.origin, eventId, token)
		: data.value;
	if (!value) throw new Error("createShareLink returned no link");
	return { value, expiresAt };
}

function shareLinkMethods(
	app: FirebaseApp,
): Pick<
	SharingPort,
	| "createShareLink"
	| "getShareLinkStatus"
	| "revokeShareLink"
	| "redeemShareLink"
> {
	return {
		createShareLink: async (eventId) =>
			toCreatedShareLink(
				eventId,
				await callFunction(app, "createShareLink", { eventId }),
			),
		getShareLinkStatus: (eventId) =>
			callFunction<ShareLinkStatus>(app, "getShareLinkStatus", { eventId }),
		revokeShareLink: (eventId) =>
			callFunction<{ revoked: boolean }>(app, "revokeShareLink", { eventId }),
		redeemShareLink: (eventId, token) =>
			callFunction<{ role: string }>(app, "redeemShareLink", {
				eventId,
				token,
			}),
	};
}

/** The `calendarFeed` function's address for this project, secret included. */
function toCreatedCalendarLink(
	projectId: string | undefined,
	{ token, expiresAt }: { token?: string; expiresAt: string },
): CreatedCalendarLink {
	if (!projectId) throw new Error("The Firebase app has no project id");
	if (!token) throw new Error("createCalendarLink returned no link");
	const host = `${FUNCTIONS_REGION}-${projectId}.cloudfunctions.net`;
	const address = `${host}/calendarFeed?token=${encodeURIComponent(token)}`;
	return {
		url: `https://${address}`,
		webcalUrl: `webcal://${address}`,
		expiresAt,
	};
}

async function createCalendarLink(
	app: FirebaseApp,
): Promise<CreatedCalendarLink> {
	try {
		return toCreatedCalendarLink(
			app.options.projectId,
			await callFunction(app, "createCalendarLink", {}),
		);
	} catch (error) {
		const { code } = Object(error) as { code?: unknown };
		if (code !== "functions/resource-exhausted") throw error;
		throw new CalendarLinkDailyLimitError({ cause: error });
	}
}

/** `CalendarLinkPort` for the signed-in account. */
export function createCalendarLinkAdapter(app: FirebaseApp): CalendarLinkPort {
	return {
		create: () => createCalendarLink(app),
		status: () =>
			callFunction<CalendarLinkStatus>(app, "getCalendarLinkStatus", {}),
		revoke: () =>
			callFunction<{ revoked: boolean }>(app, "revokeCalendarLink", {}),
	};
}

/** The refusals the person can do something about, by callable error code. */
const CLAIM_REFUSALS: Partial<Record<string, UsernameClaim>> = {
	"functions/already-exists": { kind: "taken" },
	"functions/resource-exhausted": { kind: "daily-limit" },
};

/** The refusal for this callable error; anything else is rethrown. */
function refusalOf<Refusal>(
	refusals: Partial<Record<string, Refusal>>,
	error: unknown,
): Refusal {
	const { code } = Object(error) as { code?: unknown };
	const refusal = refusals[String(code)];
	if (refusal) return refusal;
	throw error;
}

async function claimUsername(
	app: FirebaseApp,
	username: string,
): Promise<UsernameClaim> {
	try {
		const claimed = await callFunction<{ username: string }>(
			app,
			"reserveUsername",
			{ username },
		);
		return { kind: "ok", username: claimed.username };
	} catch (error) {
		return refusalOf(CLAIM_REFUSALS, error);
	}
}

/** `inviteByUsername` refusals by callable error code. */
const INVITE_REFUSALS: Partial<Record<string, UsernameInvite>> = {
	"functions/not-found": { kind: "not-found" },
	"functions/already-exists": { kind: "has-access" },
	"functions/resource-exhausted": { kind: "daily-limit" },
	"functions/invalid-argument": { kind: "invalid" },
};

async function inviteByUsername(
	app: FirebaseApp,
	invite: { eventId: string; username: string; role: EventRole },
): Promise<UsernameInvite> {
	try {
		await callFunction(app, "inviteByUsername", invite);
		return { kind: "ok" };
	} catch (error) {
		return refusalOf(INVITE_REFUSALS, error);
	}
}

/** `UsernamePort` for the account `uid`. */
export function createUsernameAdapter(
	app: FirebaseApp,
	firestore: Firestore,
	uid: string,
): UsernamePort {
	return {
		readUsername: async () => {
			const profile = await getDoc(doc(firestore, PROFILES_COLLECTION, uid));
			const username: unknown = profile.data()?.["username"];
			return typeof username === "string" ? username : "";
		},
		claimUsername: (username) => claimUsername(app, username),
	};
}

/** Where `publishDirectoryEntry` reports how it went; wired by the provider. */
export type WriteRecorder = (
	operation: string,
	outcome: "success" | "permission-denied" | "failure",
	error?: unknown,
) => void;

/** A rule denial versus anything else; offline isn't one: `setDoc` waits. */
function outcomeOf(error: unknown): "permission-denied" | "failure" {
	const { code } = Object(error) as { code?: unknown };
	return code === "permission-denied" ? "permission-denied" : "failure";
}

/** The copy of when and where (GH-791). */
const DETAIL_KEYS = [
	"eventStartDate",
	"eventEndDate",
	"eventAllDay",
	"eventLocation",
] as const;

/**
 * The copy of when and where as Firestore stores it. A field the caller did
 * not send stays absent, and so does an empty place: the rules take them as
 * optional, so an older caller's write is still valid.
 */
function eventDetailsFields(
	details: InviteEventDetails,
): Record<string, unknown> {
	const fields: Record<string, unknown> = {};
	const timestamp = (date: Date | null | undefined) =>
		date ? Timestamp.fromDate(date) : null;
	if (details.eventStartDate !== undefined) {
		fields["eventStartDate"] = timestamp(details.eventStartDate);
	}
	if (details.eventEndDate !== undefined) {
		fields["eventEndDate"] = timestamp(details.eventEndDate);
	}
	if (details.eventAllDay !== undefined) {
		fields["eventAllDay"] = details.eventAllDay;
	}
	if (details.eventLocation) fields["eventLocation"] = details.eventLocation;
	return fields;
}

/** Copies the stored fields untouched: the claim rule compares them one by one. */
function copyEventDetails(
	data: Record<string, unknown>,
): Record<string, unknown> {
	return Object.fromEntries(
		DETAIL_KEYS.filter((key) => data[key] !== undefined).map((key) => [
			key,
			data[key],
		]),
	);
}

/** A stored timestamp as a `Date`; `null` for anything else. */
function readDate(value: unknown): Date | null {
	const { toDate } = Object(value) as { toDate?: unknown };
	return typeof toDate === "function" ? (toDate.call(value) as Date) : null;
}

/** The copy as the inbox shows it: absent on older invitations. */
function readEventDetails(data: Record<string, unknown>): InviteEventDetails {
	const details: InviteEventDetails = {};
	if ("eventStartDate" in data) {
		details.eventStartDate = readDate(data["eventStartDate"]);
	}
	if ("eventEndDate" in data) {
		details.eventEndDate = readDate(data["eventEndDate"]);
	}
	if (typeof data["eventAllDay"] === "boolean") {
		details.eventAllDay = data["eventAllDay"];
	}
	if (typeof data["eventLocation"] === "string" && data["eventLocation"]) {
		details.eventLocation = data["eventLocation"];
	}
	return details;
}

function toReceivedInvite(
	id: string,
	data: Record<string, unknown>,
): ReceivedInvite {
	return {
		id,
		eventId: String(data["eventId"] ?? ""),
		eventTitle: String(data["eventTitle"] ?? ""),
		inviteeUid: String(data["inviteeUid"] ?? ""),
		invitedByName: String(data["invitedByName"] ?? ""),
		...(typeof data["invitedBy"] === "string"
			? { invitedBy: data["invitedBy"] }
			: {}),
		role: data["role"] === "editor" ? "editor" : "viewer",
		...("createdAt" in data ? { createdAt: readDate(data["createdAt"]) } : {}),
		...readEventDetails(data),
	};
}

/** Empty for a pending one, or a tombstone (ADR 0015): neither is history. */
function toDecidedInvite(
	id: string,
	data: Record<string, unknown>,
): DecidedInvite[] {
	const status = data["status"];
	if (status !== "accepted" && status !== "declined") return [];
	const decidedAt = readDate(data["decidedAt"]);
	return [{ ...toReceivedInvite(id, data), status, decidedAt }];
}

/**
 * The copy taken from the event document itself, for `restoreAccessOffer`:
 * the stored values pass through as they are, timestamps included.
 */
function eventDetailsOf(
	event: Record<string, unknown> | undefined,
): Record<string, unknown> {
	if (!event) return {};
	const location =
		typeof event["location"] === "string" ? event["location"].trim() : "";
	return {
		eventStartDate: event["startDate"] ?? null,
		eventEndDate: event["endDate"] ?? null,
		eventAllDay: typeof event["allDay"] === "boolean" ? event["allDay"] : true,
		...(location ? { eventLocation: location.slice(0, 200) } : {}),
	};
}

export function createSharingAdapter(
	app: FirebaseApp,
	firestore: Firestore,
	record: WriteRecorder = () => {},
	writerUid: () => string | undefined = () => undefined,
): SharingPort {
	/** The owner's email offers for one event: what the rules let them list. */
	const offersQuery = (eventId: string, invitedBy: string) =>
		query(
			collection(firestore, PENDING_INVITES_BY_EMAIL_COLLECTION),
			where("invitedBy", "==", invitedBy),
			where("eventId", "==", eventId),
		);

	/**
	 * The owner's own email offer for this event and address, if one is there.
	 * Left in place it outlives a uid invite and a removal: the removed guest
	 * erases their own record (ADR 0013) and claims it to get back in (GH-147).
	 * Listed rather than read: the rules hide a missing offer even from its
	 * sender, and deleting a missing one is denied, which would sink the batch.
	 */
	async function emailOfferTo(
		eventId: string,
		invitedBy: string,
		email: string,
	) {
		const id = `${eventId}_${await emailHash(email)}`;
		const snapshot = await getDocs(offersQuery(eventId, invitedBy));
		// Not `documentId() == id`: a single-id query is checked against that
		// one document, and with no offer there the rule denies it.
		return snapshot.docs.find((row) => row.id === id)?.ref;
	}

	return {
		...shareLinkMethods(app),

		inviteByUsername: (eventId, username, role) =>
			inviteByUsername(app, { eventId, username, role }),

		async findUserByEmail(email: string): Promise<DirectoryEntry | null> {
			const snapshot = await getDoc(
				doc(firestore, DIRECTORY_COLLECTION, await emailHash(email)),
			);
			return snapshot.exists() ? (snapshot.data() as DirectoryEntry) : null;
		},

		async findProfiles(
			uids: readonly string[],
		): Promise<Map<string, PublicProfile>> {
			const entries = await Promise.all(
				uids.map(async (uid) => {
					const snapshot = await getDoc(
						doc(firestore, PROFILES_COLLECTION, uid),
					).catch(() => null);

					return snapshot?.exists()
						? ([uid, snapshot.data() as PublicProfile] as const)
						: null;
				}),
			);

			return new Map(entries.filter((entry) => entry !== null));
		},

		async listPendingInvites(
			eventId: string,
			invitedBy: string,
		): Promise<PendingInviteSummary[]> {
			const snapshot = await getDocs(
				query(
					collection(firestore, INVITES_COLLECTION),
					where("invitedBy", "==", invitedBy),
					where("eventId", "==", eventId),
					where("status", "==", "pending"),
				),
			);

			return snapshot.docs.map((row) => {
				const data = row.data();
				return {
					id: row.id,
					eventId: String(data["eventId"] ?? ""),
					inviteeUid: String(data["inviteeUid"] ?? ""),
					inviteeEmail: String(data["inviteeEmail"] ?? ""),
					role: (data["role"] === "editor" ? "editor" : "viewer") as EventRole,
				};
			});
		},

		/**
		 * The write's shape depends on what, if anything, is already there —
		 * the rules require it, not just style:
		 *
		 * - No prior invitation, or one already decided (`accepted`/`declined`):
		 *   a fresh `pending` offer with `createdAt` set by the server. Inviting
		 *   someone who already declined, or re-inviting after removing them,
		 *   both start a new offer with its own date rather than resurrecting
		 *   the old one — matched on the rule side by `ownerReoffers()`, which
		 *   likewise pins `createdAt` to `request.time`.
		 * - A `pending` invitation already sitting there: this is an edit, not
		 *   a new offer, so `createdAt` carries over unchanged.
		 *   `ownerEditsWhilePending()` enforces exactly that — a full replace
		 *   with a fresh timestamp would deny the write, since a client-chosen
		 *   `createdAt` can never match what the rule expects. Skipping the
		 *   read here and letting `setDoc` collide with a still-pending row is
		 *   what silently broke "invite someone twice to fix a typo'd role"
		 *   before this fix: `PERMISSION_DENIED` on every retry, because a
		 *   fresh timestamp never equals the stored one.
		 */
		async inviteToEvent(
			invite: InviteOffer & { inviteeUid: string },
		): Promise<void> {
			const ref = doc(
				firestore,
				INVITES_COLLECTION,
				inviteId(invite.eventId, invite.inviteeUid),
			);
			const [existing, offer] = await Promise.all([
				getDoc(ref),
				emailOfferTo(invite.eventId, invite.invitedBy, invite.inviteeEmail),
			]);
			const createdAt =
				existing.exists() && existing.data()["status"] === "pending"
					? existing.data()["createdAt"]
					: serverTimestamp();

			const batch = writeBatch(firestore);
			if (offer) batch.delete(offer);
			batch.set(ref, {
				eventId: invite.eventId,
				eventTitle: invite.eventTitle,
				inviteeUid: invite.inviteeUid,
				inviteeEmail: invite.inviteeEmail,
				invitedBy: invite.invitedBy,
				invitedByName: invite.invitedByName,
				role: invite.role,
				status: "pending",
				createdAt,
				decidedAt: null,
				...eventDetailsFields(invite),
			});
			await batch.commit();
		},

		async listEmailOffers(
			eventId: string,
			invitedBy: string,
		): Promise<EmailOfferSummary[]> {
			const snapshot = await getDocs(offersQuery(eventId, invitedBy));
			return snapshot.docs.map((row) => {
				const data = row.data();
				return {
					id: row.id,
					eventId: String(data["eventId"] ?? ""),
					inviteeEmail: String(data["inviteeEmail"] ?? ""),
					role: (data["role"] === "editor" ? "editor" : "viewer") as EventRole,
				};
			});
		},

		async revokeEmailOffer(id: string): Promise<void> {
			await deleteDoc(doc(firestore, PENDING_INVITES_BY_EMAIL_COLLECTION, id));
		},

		async offerInviteByEmail(offer: InviteOffer): Promise<void> {
			const hash = await emailHash(offer.inviteeEmail);
			const ref = doc(
				firestore,
				PENDING_INVITES_BY_EMAIL_COLLECTION,
				`${offer.eventId}_${hash}`,
			);
			const write = () =>
				setDoc(ref, {
					eventId: offer.eventId,
					eventTitle: offer.eventTitle,
					inviteeEmail: offer.inviteeEmail.trim().toLowerCase(),
					// What the invitee lists by when signing up (GH-280).
					emailHash: hash,
					invitedBy: offer.invitedBy,
					invitedByName: offer.invitedByName,
					role: offer.role,
					createdAt: serverTimestamp(),
					// The offer lapses (HU-434): the rules cap it, a TTL policy deletes it.
					expiresAt: Timestamp.fromMillis(offerExpiresAt(Date.now())),
					...eventDetailsFields(offer),
				});

			// The rules allow no update and hide a missing offer even from its
			// sender, so a re-offer shows up as a denied overwrite. If the delete
			// fails too, nothing was there and the first error stands.
			try {
				await write();
			} catch (error) {
				await deleteDoc(ref).catch(() => {
					throw error;
				});
				await write();
			}
		},

		async changeInviteRole(id: string, role: EventRole): Promise<void> {
			await updateDoc(doc(firestore, INVITES_COLLECTION, id), { role });
		},

		async revokeInvite(id: string): Promise<void> {
			await deleteDoc(doc(firestore, INVITES_COLLECTION, id));
		},

		watchReceivedInvites(uid, onChange) {
			return onSnapshot(
				query(
					collection(firestore, INVITES_COLLECTION),
					where("inviteeUid", "==", uid),
					where("status", "==", "pending"),
				),
				(snapshot) => {
					onChange(
						snapshot.docs.map((row) => toReceivedInvite(row.id, row.data())),
					);
				},
				() => {},
			);
		},

		watchDecidedInvites(uid, onChange) {
			return onSnapshot(
				query(
					collection(firestore, INVITES_COLLECTION),
					where("inviteeUid", "==", uid),
				),
				(snapshot) => {
					onChange(
						snapshot.docs.flatMap((row) => toDecidedInvite(row.id, row.data())),
					);
				},
				() => {},
			);
		},

		/**
		 * Updating the invitation rather than deleting it is what turns a
		 * decision into a record. It also has to happen in the same batch as
		 * the membership write: the rule requires the invitation to already
		 * read `accepted` by the time the event write is evaluated, or the
		 * whole batch is denied — see `acceptsInvite()` in `firestore.rules`.
		 */
		async acceptInvite(invite: ReceivedInvite, email?: string): Promise<void> {
			const batch = writeBatch(firestore);

			// The invitee may read their own offer id even when it is missing,
			// but deleting a missing one would deny the batch.
			if (email) {
				const offer = await getDoc(
					doc(
						firestore,
						PENDING_INVITES_BY_EMAIL_COLLECTION,
						`${invite.eventId}_${await emailHash(email)}`,
					),
				);
				if (offer.exists()) batch.delete(offer.ref);
			}

			batch.update(doc(firestore, "events", invite.eventId), {
				memberIds: arrayUnion(invite.inviteeUid),
				[`roles.${invite.inviteeUid}`]: invite.role,
				...writtenBy(invite.inviteeUid),
			});
			batch.update(doc(firestore, INVITES_COLLECTION, invite.id), {
				status: "accepted",
				decidedAt: serverTimestamp(),
			});

			await batch.commit();
		},

		async claimPendingOffers(user: SessionUser): Promise<number> {
			if (!user.email || !user.emailVerified) return 0;

			const offers = await getDocs(
				query(
					collection(firestore, PENDING_INVITES_BY_EMAIL_COLLECTION),
					where("emailHash", "==", await emailHash(user.email)),
				),
			);

			// One batch per offer: the rules refuse the claim when the id is taken
			// (a tombstone, an earlier invitation), and that must not sink the rest.
			let claimed = 0;
			for (const offer of offers.docs) {
				const data = offer.data();
				// The rules refuse to spend an expired offer; skip it rather than
				// let its batch fail. The TTL policy removes it in time.
				const expiresAt = data["expiresAt"] as
					| { toMillis(): number }
					| undefined;
				if (isOfferExpired(expiresAt?.toMillis(), Date.now())) continue;
				const eventId = String(data["eventId"] ?? "");
				const batch = writeBatch(firestore);
				batch.delete(offer.ref);
				batch.set(
					doc(firestore, INVITES_COLLECTION, inviteId(eventId, user.uid)),
					{
						eventId,
						eventTitle: data["eventTitle"],
						inviteeUid: user.uid,
						inviteeEmail: data["inviteeEmail"],
						invitedBy: data["invitedBy"],
						invitedByName: data["invitedByName"] ?? "",
						role: data["role"],
						status: "pending",
						createdAt: serverTimestamp(),
						decidedAt: null,
						...copyEventDetails(data),
					},
				);
				try {
					await batch.commit();
					claimed++;
				} catch (error) {
					record("claimPendingOffers", outcomeOf(error), error);
				}
			}
			return claimed;
		},

		async declineInvite(id: string): Promise<void> {
			await updateDoc(doc(firestore, INVITES_COLLECTION, id), {
				status: "declined",
				decidedAt: serverTimestamp(),
			});
		},

		async undoDeclineInvite(id: string): Promise<void> {
			await updateDoc(doc(firestore, INVITES_COLLECTION, id), {
				status: "pending",
				decidedAt: null,
			});
		},

		async updateEventMembership(
			eventId: string,
			membership: { memberIds: string[]; roles: Record<string, EventRole> },
			removedUid?: string,
		): Promise<string | undefined> {
			const batch = writeBatch(firestore);
			batch.update(doc(firestore, "events", eventId), {
				...membership,
				...writtenBy(writerUid()),
			});
			let knownEmail: string | undefined;

			if (removedUid) {
				// The tombstone is what keeps them out (ADR 0015). Spending the
				// offer to the address on their record below is only cleanup: the
				// record may be gone, or name an address they no longer use.
				const ref = doc(
					firestore,
					INVITES_COLLECTION,
					inviteId(eventId, removedUid),
				);
				const [record, event] = await Promise.all([
					getDoc(ref),
					getDoc(doc(firestore, "events", eventId)),
				]);
				batch.set(
					ref,
					inviteTombstone(
						eventId,
						removedUid,
						String(event.data()?.["userId"] ?? ""),
						serverTimestamp(),
					),
				);
				// `inviteeEmail` is optional on an invitation: without one there is
				// no address to match, so nothing to spend.
				const { inviteeEmail, invitedBy } = record.data() ?? {};
				if (
					typeof inviteeEmail === "string" &&
					inviteeEmail &&
					typeof invitedBy === "string"
				) {
					knownEmail = inviteeEmail;
					const offer = await emailOfferTo(eventId, invitedBy, inviteeEmail);
					if (offer) batch.delete(offer);
				}
			}

			await batch.commit();
			return knownEmail;
		},

		async restoreAccessOffer(
			eventId: string,
			uid: string,
			role: EventRole,
			details: { invitedByName: string; inviteeEmail?: string },
		): Promise<void> {
			const ref = doc(firestore, INVITES_COLLECTION, inviteId(eventId, uid));
			// Read and write in one transaction. `ownerReoffers()` accepts an
			// overwrite of accepted and declined records, so a check followed by a
			// plain write could erase a newer decision made from another tab, or
			// recreate a tombstone that was just deleted. A transaction retries
			// when what it read has changed, and the check then runs again.
			await runTransaction(firestore, async (transaction) => {
				const [record, event] = await Promise.all([
					transaction.get(ref),
					transaction.get(doc(firestore, "events", eventId)),
				]);
				// Only over a tombstone: anything else is someone else's change
				// since the removal.
				if (record.data()?.["status"] !== "removed") {
					throw new Error("There is no removal to offer again.");
				}
				// The shape `inviteToEvent` writes over a decided invitation, which
				// `ownerReoffers()` accepts: a whole document with a fresh `createdAt`.
				transaction.set(ref, {
					eventId,
					eventTitle: String(event.data()?.["title"] ?? ""),
					inviteeUid: uid,
					...(details.inviteeEmail
						? { inviteeEmail: details.inviteeEmail }
						: {}),
					invitedBy: String(event.data()?.["userId"] ?? ""),
					invitedByName: details.invitedByName,
					role,
					status: "pending",
					createdAt: serverTimestamp(),
					decidedAt: null,
					...eventDetailsOf(event.data()),
				});
			});
		},

		/**
		 * **Only if the email is verified.** Firebase Auth happily lets anyone
		 * register with any address, so without this condition signing up with
		 * someone else's email would be enough to collect their invitations.
		 * The rule enforces it anyway; this just avoids a write that was going
		 * to bounce.
		 */
		async publishDirectoryEntry(user: SessionUser): Promise<void> {
			if (!user.email || !user.emailVerified) return;

			const entry: DirectoryEntry = {
				uid: user.uid,
				displayName: user.displayName ?? "",
				photoURL: user.photoURL ?? "",
			};

			try {
				await Promise.all([
					setDoc(
						doc(firestore, DIRECTORY_COLLECTION, await emailHash(user.email)),
						entry,
					),
					// Merge: the server's `username` lives on this document too.
					setDoc(
						doc(firestore, PROFILES_COLLECTION, user.uid),
						{ displayName: entry.displayName, photoURL: entry.photoURL },
						{ merge: true },
					),
				]);
			} catch (error) {
				// Both callers swallow this rejection; the record is all that's left.
				record("publishDirectoryEntry", outcomeOf(error), error);
				throw error;
			}
			record("publishDirectoryEntry", "success");
		},
	};
}
