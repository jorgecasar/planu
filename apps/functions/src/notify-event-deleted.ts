/**
 * Push notice to the other members when a shared plan is deleted (HU-1337).
 * Only the owner can delete, so they get none. The text is generic: a lock
 * screen is not a private place.
 */

import { requireTimeZone, toDate } from "./schedule-sends.js";
import { type SendPushDeps, sendPushWithCleanup } from "./send-push.js";

type Data = Record<string, unknown>;

const DELETED_NOTICE = {
	title: "Planu",
	body: "Un plan compartido se ha cancelado",
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** `DEFAULT_DURATION_MS` of `apps/web/src/domain/effective-end.ts`. */
const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

export interface NotifyEventDeletedDeps extends SendPushDeps {
	getSettings(uid: string): Promise<Data | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	now(): Date;
}

export type NotifyDeletedOutcome = "sent" | "past" | "no-recipients";

/**
 * Same rule as `effectiveEnd` in the web app. An all-day date is stored as the
 * writer's local midnight, so its day ends 24 hours later.
 */
export function endOf(event: Data): number | undefined {
	const start = toDate(event["startDate"])?.getTime();
	const end = toDate(event["endDate"])?.getTime();
	const last =
		end !== undefined && start !== undefined
			? Math.max(start, end)
			: (end ?? start);
	if (last === undefined) return undefined;
	if (event["allDay"] !== false) return last + DAY_MS;
	return end === undefined ? last + DEFAULT_DURATION_MS : last;
}

/** Every member but the owner; nobody if the owner is unknown. */
function guestsOf(event: Data): string[] {
	const owner = event["userId"];
	const members = event["memberIds"];
	if (typeof owner !== "string" || !Array.isArray(members)) return [];
	const guests = members.filter(
		(id): id is string =>
			typeof id === "string" && id.trim() !== "" && id !== owner,
	);
	return [...new Set(guests)];
}

/** Consent recorded and not withdrawn by turning every notice off. */
function allowsNotices(settings: Data | undefined): boolean {
	const version = settings?.["consentVersion"];
	if (typeof version !== "number" || version <= 0) return false;
	return ["invitations", "expiring", "starting"].some(
		(name) => settings?.[name] === true,
	);
}

export async function devicesOf(
	uid: string,
	deps: Pick<NotifyEventDeletedDeps, "getSettings" | "listPushTokens">,
): Promise<readonly string[]> {
	const settings = await deps.getSettings(uid);
	requireTimeZone(settings, uid);
	return allowsNotices(settings) ? deps.listPushTokens(uid) : [];
}

export async function handleEventDeleted(
	event: Data | undefined,
	deps: NotifyEventDeletedDeps,
): Promise<NotifyDeletedOutcome> {
	if (!event) return "no-recipients";
	const end = endOf(event);
	if (end !== undefined && end <= deps.now().getTime()) return "past";
	const devices = await Promise.all(
		guestsOf(event).map((uid) => devicesOf(uid, deps)),
	);
	const tokens = devices.flat().filter((token) => token.trim() !== "");
	if (tokens.length === 0) return "no-recipients";
	await sendPushWithCleanup(
		{ tokens, notification: { ...DELETED_NOTICE }, data: { kind: "deleted" } },
		deps,
	);
	return "sent";
}
