/**
 * Push notice when an invitation is created (HU-895). The payload is generic
 * on purpose: no inviter, event or personal data leaves the server, because
 * a lock screen is not a private place.
 */

export const INVITATION_NOTICE = {
	title: "Planu",
	body: "Tienes una invitación nueva",
} as const;

export interface InvitationMulticast {
	tokens: string[];
	notification: { title: string; body: string };
}

export interface NotifyInvitationDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	messaging: {
		sendEachForMulticast(message: InvitationMulticast): Promise<unknown>;
	};
}

export type NotifyOutcome = "sent" | "not-pending" | "no-consent" | "no-tokens";

/** The invitee's uid, only for a well-formed pending invitation. */
const pendingInviteeUid = (
	invite: Record<string, unknown> | undefined,
): string | undefined => {
	if (invite?.["status"] !== "pending") return undefined;
	const uid = invite["inviteeUid"];
	return typeof uid === "string" && uid.trim() !== "" ? uid : undefined;
};

/** Opted in to invitation notices, with consent recorded. */
const allowsInvitationNotices = (
	settings: Record<string, unknown> | undefined,
): boolean => {
	const version = settings?.["consentVersion"];
	return (
		settings?.["invitations"] === true &&
		typeof version === "number" &&
		version > 0
	);
};

export async function handleInvitationCreated(
	invite: Record<string, unknown> | undefined,
	deps: NotifyInvitationDeps,
): Promise<NotifyOutcome> {
	const uid = pendingInviteeUid(invite);
	if (!uid) return "not-pending";
	if (!allowsInvitationNotices(await deps.getSettings(uid))) {
		return "no-consent";
	}
	const tokens = (await deps.listPushTokens(uid)).filter(
		(token) => token.trim() !== "",
	);
	if (tokens.length === 0) return "no-tokens";
	await deps.messaging.sendEachForMulticast({
		tokens,
		notification: { ...INVITATION_NOTICE },
	});
	return "sent";
}
