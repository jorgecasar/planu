import { msg } from "@lit/localize";
import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import type {
	SharingPort,
	UsernameInvite,
} from "../../application/ports/sharing.js";
import type { EventRole } from "../../domain/event.js";

type Refusal = Exclude<UsernameInvite["kind"], "ok"> | "failed";

const refusalText = (refusal: Refusal): string => {
	switch (refusal) {
		case "not-found":
			return msg("No one has that username.");
		case "has-access":
			return msg("That person already has access to this plan.");
		case "daily-limit":
			return msg(
				"You have reached today's limit of invitations by username. Try again tomorrow.",
			);
		case "invalid":
			return msg(
				"That username cannot be invited. Check how it is written; you cannot invite yourself.",
			);
		case "failed":
			return msg("The invitation could not be saved. Please try again.");
	}
};

/** Invites by username. Resolves to why it was refused, if it was. */
export async function inviteByUsername(
	sharing: SharingPort,
	errorReporter: ErrorReporterPort,
	invite: { eventId: string; username: string; role: EventRole },
): Promise<string | undefined> {
	try {
		const { eventId, username, role } = invite;
		const { kind } = await sharing.inviteByUsername(eventId, username, role);
		return kind === "ok" ? undefined : refusalText(kind);
	} catch (error) {
		errorReporter.report(error, "username-invite");
		return refusalText("failed");
	}
}
