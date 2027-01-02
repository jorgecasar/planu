/**
 * Push notice when an invitation is created (HU-895). The visible text is
 * generic on purpose: no inviter, event or personal data, because a lock screen
 * is not a private place. The only data is the invitation id, so a tap can
 * point at it in the inbox (HU-958). No tag or collapse key: each invitation
 * gets its own notice.
 */

import { requireTimeZone } from "./schedule-sends.js";
import { type SendPushDeps, sendPushWithCleanup } from "./send-push.js";

const INVITATION_NOTICE = {
	title: "Planu",
	body: "Tienes una invitación nueva",
} as const;

export interface NotifyInvitationDeps extends SendPushDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	/** Counts one notice of the pair; false when its notice limit is reached. */
	reserveNotice(invitedBy: string, inviteeUid: string): Promise<boolean>;
}

export type NotifyOutcome =
	"sent" | "not-pending" | "no-consent" | "no-tokens" | "limited";

const isUid = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";

/** Both uids, only for a well-formed pending invitation. */
const pendingPair = (
	invite: Record<string, unknown> | undefined,
): { invitedBy: string; uid: string } | undefined => {
	if (invite?.["status"] !== "pending") return undefined;
	const { invitedBy, inviteeUid: uid } = invite;
	return isUid(invitedBy) && isUid(uid) ? { invitedBy, uid } : undefined;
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
	inviteId?: string,
): Promise<NotifyOutcome> {
	const pair = pendingPair(invite);
	if (!pair) return "not-pending";
	const { invitedBy, uid } = pair;
	const settings = await deps.getSettings(uid);
	requireTimeZone(settings, uid);
	if (!allowsInvitationNotices(settings)) return "no-consent";
	const tokens = (await deps.listPushTokens(uid)).filter(
		(token) => token.trim() !== "",
	);
	if (tokens.length === 0) return "no-tokens";
	if (!(await deps.reserveNotice(invitedBy, uid))) return "limited";
	await sendPushWithCleanup(
		{
			tokens,
			notification: { ...INVITATION_NOTICE },
			...(inviteId?.trim() ? { data: { inviteId } } : {}),
		},
		deps,
	);
	return "sent";
}
