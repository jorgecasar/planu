import { msg } from "@lit/localize";
import type { SessionUser } from "../../application/ports/session.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import type { EventRole, StoredEvent } from "../../domain/event.js";
import { inviteEventDetails } from "../../domain/invite-event-details.js";

interface EmailInvite {
	event: StoredEvent;
	user: SessionUser;
	email: string;
	role: EventRole;
	atCapacity: () => boolean;
}

/**
 * Offers the plan to an address. Resolves to why it was refused, if it was;
 * rejects when the lookup or the write fails.
 */
export async function inviteByEmail(
	sharing: SharingPort,
	{ event, user, email, role, atCapacity }: EmailInvite,
): Promise<string | undefined> {
	// A rejection is a failed lookup, not "no account".
	const invited = await sharing.findUserByEmail(email);

	if (invited?.uid === event.userId) return msg("You already own this plan.");
	if (invited && event.memberIds?.includes(invited.uid)) {
		return msg("That person is already in this plan.");
	}
	// Counting members alone oversubscribes: with 19 guests and 5 live
	// invitations, the first to accept gets in and the rest are told to
	// try again for something retrying will never fix.
	if (atCapacity()) return msg("This plan has reached its limit of guests.");

	// An offer, not a membership. They join when they accept; until then
	// nothing of this event reaches them. With no account the offer waits
	// by email, and the notice shown is the same either way so it does
	// not reveal whether the address is registered (ADR 0012).
	const offer = {
		eventId: event.id,
		eventTitle: event.title,
		inviteeEmail: email,
		invitedBy: user.uid,
		invitedByName: user.displayName ?? "",
		role,
		// The invitee cannot read the event before accepting (GH-791).
		...inviteEventDetails(event),
	};
	if (invited) {
		await sharing.inviteToEvent({ ...offer, inviteeUid: invited.uid });
	} else {
		await sharing.offerInviteByEmail(offer);
	}
	return undefined;
}
