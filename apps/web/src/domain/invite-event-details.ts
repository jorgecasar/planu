import type { PlanuEvent } from "./event.js";

/**
 * When and where an event is, copied onto its invitation (GH-791).
 *
 * The invitee cannot read the event until they accept — that is the point of
 * an invitation — so without a copy they would be asked to say yes to a title
 * they cannot place in their week. Same reason `eventTitle` already travels
 * on the invitation. Every field is optional: invitations written before this
 * carry none, and the inbox then says there is no date yet.
 */
export interface InviteEventDetails {
	/** `null` when the event has no start date; absent on older invitations. */
	eventStartDate?: Date | null;
	eventEndDate?: Date | null;
	eventAllDay?: boolean;
	eventLocation?: string;
}

/** The cap `firestore.rules` puts on `eventLocation`, same as on the event. */
const MAX_LOCATION = 200;

/** Takes the copy from the owner's event at the moment they invite. */
export function inviteEventDetails(
	event: Pick<PlanuEvent, "startDate" | "endDate" | "allDay" | "location">,
): Required<InviteEventDetails> {
	return {
		eventStartDate: event.startDate ?? null,
		eventEndDate: event.endDate ?? null,
		eventAllDay: event.allDay,
		eventLocation: (event.location ?? "").trim().slice(0, MAX_LOCATION),
	};
}
