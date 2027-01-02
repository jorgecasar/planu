import { createContext } from "@lit/context";
import type { EventRole } from "../../domain/event.js";
import type { InviteEventDetails } from "../../domain/invite-event-details.js";
import type { SessionUser } from "./session.js";

/**
 * What `share-dialog.ts` needs to invite, list and manage the people on an
 * event, plus the two triggers that keep the directory current
 * (`firebase-provider.ts`'s `onAuthStateChanged` and `profile-view.ts`'s "I
 * have verified it" button), and what `invitations-inbox.ts` needs to answer
 * the invitations someone received.
 *
 * Not a general events port: like `AccountDataPort`, it is deliberately
 * narrow — two components and two triggers, not every operation the
 * `userDirectory`/`userProfiles`/`eventInvites` collections could ever
 * support. Widening it the day another use case needs more is fine; not
 * before.
 */

/** What is published about each user. Nothing else: the rule enforces it. */
export interface DirectoryEntry {
	uid: string;
	displayName: string;
	photoURL: string;
}

/** How a guest is shown in the list. */
export interface PublicProfile {
	displayName: string;
	photoURL: string;
	/** Claimed username, written by the server only. */
	username?: string;
}

/** One live, undecided invitation — the shape `share-dialog.ts` shows. */
export interface PendingInviteSummary {
	id: string;
	eventId: string;
	inviteeUid: string;
	inviteeEmail: string;
	role: EventRole;
}

/** One offer made to an email with no account yet, as the owner sees it. */
export interface EmailOfferSummary {
	id: string;
	eventId: string;
	inviteeEmail: string;
	role: EventRole;
}

/**
 * A pending invitation addressed to the current user — what the inbox shows.
 * When and where come from the copy on the invitation (GH-791), absent on
 * older ones.
 */
export interface ReceivedInvite extends InviteEventDetails {
	id: string;
	eventId: string;
	/** Carried on the invitation because the invitee cannot read the event yet. */
	eventTitle: string;
	inviteeUid: string;
	invitedByName: string;
	/** The inviter's uid, to read their public profile. */
	invitedBy?: string;
	role: EventRole;
	/** `null` while the server timestamp is pending. */
	createdAt?: Date | null;
}

/** An invitation the invitee already answered (HU-1331). */
export interface DecidedInvite extends ReceivedInvite {
	status: "accepted" | "declined";
	decidedAt: Date | null;
}

/**
 * What it takes to offer an event, to a uid or to an email with no account.
 * When and where are copied from the event (GH-791): the invitee cannot read
 * it before accepting.
 */
export interface InviteOffer extends InviteEventDetails {
	eventId: string;
	eventTitle: string;
	/**
	 * The address the owner typed, shown back to them.
	 *
	 * It lives on the invitation and not on the public profile because only two
	 * people ever read one: the owner, who already knows the address because
	 * they wrote it, and its recipient. On `userProfiles` it would instead hand
	 * every guest of an event the addresses of all the others.
	 */
	inviteeEmail: string;
	invitedBy: string;
	invitedByName: string;
	role: EventRole;
}

/** A new link: `value` is its secret, given out this one time. */
export interface CreatedShareLink {
	value: string;
	expiresAt: string;
}

export interface ShareLinkStatus {
	active: boolean;
	createdAt?: string;
	expiresAt?: string;
}

/** How an invitation by username went; the refusals are not failures. */
export interface UsernameInvite {
	kind: "ok" | "not-found" | "has-access" | "daily-limit" | "invalid";
}

export interface SharingPort {
	/**
	 * Invites whoever holds `username` to the event. `invalid` covers a
	 * malformed name and inviting yourself; any other failure rejects.
	 */
	inviteByUsername(
		eventId: string,
		username: string,
		role: EventRole,
	): Promise<UsernameInvite>;

	/** Creates or regenerates the event's link. Owner with a verified email only. */
	createShareLink(eventId: string): Promise<CreatedShareLink>;

	getShareLinkStatus(eventId: string): Promise<ShareLinkStatus>;

	/** Disables the link; whoever already joined keeps access. */
	revokeShareLink(eventId: string): Promise<{ revoked: boolean }>;

	/**
	 * Joins the event of a live link and resolves with the caller's role.
	 * Verified accounts only; rejects when the link can't be used.
	 */
	redeemShareLink(eventId: string, value: string): Promise<{ role: string }>;

	/**
	 * Finds who an email belongs to, or `null` if they have no account.
	 *
	 * `null` means the lookup succeeded and found nothing. A rejected promise
	 * means the lookup itself failed and must not be mistaken for "no
	 * account"; see `share-dialog.ts`'s `#onInvite`, the only caller.
	 */
	findUserByEmail(email: string): Promise<DirectoryEntry | null>;

	/** How to display each of these uids; a uid with no entry is not an error. */
	findProfiles(uids: readonly string[]): Promise<Map<string, PublicProfile>>;

	/** Live, pending invitations for one event, offered by one owner. */
	listPendingInvites(
		eventId: string,
		invitedBy: string,
	): Promise<PendingInviteSummary[]>;

	/** The email offers one owner has made for one event and nobody has claimed. */
	listEmailOffers(
		eventId: string,
		invitedBy: string,
	): Promise<EmailOfferSummary[]>;

	/** Withdraws an email offer, so it can no longer be claimed (GH-192). */
	revokeEmailOffer(id: string): Promise<void>;

	/**
	 * Offers the event to a known uid, or edits an existing pending offer. An
	 * email offer to the same address is withdrawn with it (GH-147).
	 */
	inviteToEvent(invite: InviteOffer & { inviteeUid: string }): Promise<void>;

	/**
	 * Offers the event to an email with no account yet, replacing any offer
	 * already made to it (ADR 0012).
	 */
	offerInviteByEmail(offer: InviteOffer): Promise<void>;

	/** Changes the role on a pending invitation nobody has decided yet. */
	changeInviteRole(id: string, role: EventRole): Promise<void>;

	/** Revokes an invitation nobody has answered yet. */
	revokeInvite(id: string): Promise<void>;

	/**
	 * Watches the pending invitations addressed to `uid`, live. Returns the
	 * unsubscribe. A failed listen leaves the last list in place.
	 */
	watchReceivedInvites(
		uid: string,
		onChange: (invites: ReceivedInvite[]) => void,
	): () => void;

	/**
	 * Watches the invitations `uid` accepted or declined, as above. Optional:
	 * a port without it has no history, and the inbox shows none.
	 */
	watchDecidedInvites?(
		uid: string,
		onChange: (invites: DecidedInvite[]) => void,
	): () => void;

	/**
	 * Joins the event and marks the invitation accepted, atomically. With the
	 * invitee's `email`, also spends any email offer of the same event to it:
	 * the rules refuse a join that leaves one behind (GH-147).
	 */
	acceptInvite(invite: ReceivedInvite, email?: string): Promise<void>;
	/**
	 * Turns every email offer waiting for the user's verified address into a
	 * pending invitation, each in its own batch (GH-280). One that fails (a
	 * tombstone, a taken id) is recorded and left in place without stopping
	 * the others. Resolves with how many were claimed; 0 for an unverified or
	 * email-less user.
	 */
	claimPendingOffers(user: SessionUser): Promise<number>;

	/** Declines invitation `id`. The record stays, so it can be reconsidered later. */
	declineInvite(id: string): Promise<void>;

	/** Puts an invitation the invitee declined back to pending. */
	undoDeclineInvite(id: string): Promise<void>;

	/**
	 * Rewrites an event's membership — adding, removing or re-roling a guest.
	 * With `removedUid`, also leaves a tombstone (ADR 0015) and withdraws any
	 * email offer to the address on their record (GH-147). Resolves to that
	 * address, if the record had one: the tombstone keeps none, so this is the
	 * only chance to hold on to it for `restoreAccessOffer`.
	 */
	updateEventMembership(
		eventId: string,
		membership: { memberIds: string[]; roles: Record<string, EventRole> },
		removedUid?: string,
	): Promise<string | undefined>;

	/**
	 * Offers the event again to someone the owner just removed, over their
	 * tombstone. Only an offer: it writes no `memberIds` and no email offer, and
	 * the person is back in when they accept. Rejects, writing nothing, unless
	 * the record is still a tombstone.
	 */
	restoreAccessOffer(
		eventId: string,
		uid: string,
		role: EventRole,
		details: { invitedByName: string; inviteeEmail?: string },
	): Promise<void>;

	/** Publishes or refreshes the current user's directory entry. */
	publishDirectoryEntry(user: SessionUser): Promise<void>;
}

/**
 * The port's Lit context. No safe no-op default: there is no harmless way to
 * satisfy an invite or a directory lookup, same shape as `accountDataContext`.
 */
export const sharingContext = createContext<SharingPort | undefined>(
	Symbol("planu-sharing"),
);
