/**
 * Push notice to the other members when a shared plan changes its start, end,
 * chosen day or place (HU-1316). Whoever made the change gets none, and each
 * person gets at most one per plan and hour. The text is generic: a lock screen
 * is not a private place.
 */

import {
	devicesOf,
	endOf,
	type NotifyEventDeletedDeps,
} from "./notify-event-deleted.js";
import { toDate } from "./schedule-sends.js";
import { sendPushWithCleanup } from "./send-push.js";

type Data = Record<string, unknown>;

const CHANGED_NOTICE = {
	title: "Planu",
	body: "Un plan compartido ha cambiado",
} as const;

export interface NotifyEventChangedDeps extends NotifyEventDeletedDeps {
	wasNotifiedWithinHour(eventId: string, userId: string): Promise<boolean>;
	/** `false` when another run claimed this hour first. */
	markNotified(eventId: string, userId: string): Promise<boolean | undefined>;
}

export type NotifyChangedOutcome =
	"sent" | "unchanged" | "past" | "no-recipients";

const momentOf = (value: unknown): number | undefined =>
	toDate(value)?.getTime();

/** Whether start, end, chosen day or place differ. */
function movedPlan(before: Data, after: Data): boolean {
	const dateMoved = ["startDate", "endDate", "plannedAt"].some(
		(name) => momentOf(before[name]) !== momentOf(after[name]),
	);
	return dateMoved || (before["location"] ?? "") !== (after["location"] ?? "");
}

/** Members of a shared plan, without whoever wrote this change. */
function othersOf(event: Data): string[] {
	const members = event["memberIds"];
	if (!Array.isArray(members)) return [];
	const ids = new Set(
		members.filter(
			(id): id is string => typeof id === "string" && id.trim() !== "",
		),
	);
	if (ids.size < 2) return [];
	return [...ids].filter((id) => id !== event["updatedBy"]);
}

/** The devices to alert for one person, claiming their hour if there are any. */
async function claimDevices(
	eventId: string,
	uid: string,
	deps: NotifyEventChangedDeps,
): Promise<readonly string[]> {
	const devices = (await devicesOf(uid, deps)).filter(
		(token) => token.trim() !== "",
	);
	if (devices.length === 0) return [];
	if (await deps.wasNotifiedWithinHour(eventId, uid)) return [];
	// Claimed before sending: a retry must not alert twice.
	const claimed = await deps.markNotified(eventId, uid);
	return claimed === false ? [] : devices;
}

export async function handleEventChanged(
	eventId: string,
	before: Data | undefined,
	after: Data | undefined,
	deps: NotifyEventChangedDeps,
): Promise<NotifyChangedOutcome> {
	if (!before || !after || !movedPlan(before, after)) return "unchanged";
	const end = endOf(after);
	if (end !== undefined && end <= deps.now().getTime()) return "past";
	const devices = await Promise.all(
		othersOf(after).map((uid) => claimDevices(eventId, uid, deps)),
	);
	const tokens = devices.flat();
	if (tokens.length === 0) return "no-recipients";
	await sendPushWithCleanup(
		{
			tokens,
			notification: { ...CHANGED_NOTICE },
			data: { kind: "changed", eventId },
		},
		deps,
	);
	return "sent";
}
