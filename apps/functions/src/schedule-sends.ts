/**
 * Keeps `scheduledSends/{eventId}_{uid}` up to date (HU-1048): the next alert
 * of one person for one event. Contract in `docs/backend.json`. Nothing is
 * sent here (`send-alerts.ts` does). An event write also removes what is left of
 * a deleted event or a removed member (HU-1049, HU-1322).
 */

import { logger } from "firebase-functions";
import {
	LEAD_TIMES_MIN,
	type ReminderEventDates,
	type ReminderMilestone,
	reminderMilestones,
} from "./reminder-milestones.js";

type Data = Record<string, unknown>;

/** HU-1088: accepted settings must carry a time zone; scream when they don't. */
export const requireTimeZone = (
	settings: Data | undefined,
	userId: string,
): void => {
	const version = settings?.["consentVersion"];
	if (typeof version !== "number" || version <= 0) return;
	const timeZone = settings?.["timeZone"];
	if (typeof timeZone === "string" && timeZone !== "") return;
	logger.error("Notification settings accepted without a time zone", {
		userId,
	});
};
type LeadTime = (typeof LEAD_TIMES_MIN)[number];

export interface ScheduledSend {
	eventId: string;
	userId: string;
	kind: ReminderMilestone["kind"] | null;
	nextSendAt: Date | null;
	sent: ReminderMilestone[];
}

export interface NextSendInput {
	eventId: string;
	userId: string;
	reminder: Data | undefined;
	event: ReminderEventDates;
	settings: Data | undefined;
	sent: ReminderMilestone[];
	now: Date;
	/** The stored document's pending {kind, nextSendAt}, if any. */
	pending?: { kind: ReminderMilestone["kind"] | null; nextSendAt: Date | null };
}

export interface ScheduleDeps {
	getEvent(eventId: string): Promise<Data | undefined>;
	getReminder(eventId: string, userId: string): Promise<Data | undefined>;
	listReminders(eventId: string): Promise<readonly Data[]>;
	getSettings(userId: string): Promise<Data | undefined>;
	getSend(sendId: string): Promise<Data | undefined>;
	saveSend(sendId: string, send: ScheduledSend): Promise<void>;
	deleteSend(sendId: string): Promise<void>;
	/** Deletes reminders, sends and answers of whoever is no longer in the event. */
	removeStale?(eventId: string): Promise<void>;
	now(): Date;
}

export interface SettingsScheduleDeps extends ScheduleDeps {
	/** Every event reminder of one person. */
	listUserReminders(userId: string): Promise<readonly Data[]>;
	/** Ids of the events this person is a member of, own or shared. */
	listUserEventIds(userId: string): Promise<readonly string[]>;
}

/** Runs one person's recalculation, e.g. inside its own transaction. */
export type PersonScope = (
	run: (deps: ScheduleDeps) => Promise<void>,
) => Promise<void>;

const isLeadTime = (value: unknown): value is LeadTime =>
	LEAD_TIMES_MIN.some((lead) => lead === value);

const isTimeZone = (value: unknown): value is string => {
	if (typeof value !== "string" || !/^[A-Za-z]/.test(value)) return false;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: value });
		return true;
	} catch {
		// `Intl` throws a RangeError for unknown zones: that means invalid input.
		return false;
	}
};

/**
 * Alerts this person gets (ADR 0037): no reminder means the account lead times,
 * `notify: false` silences. Anything incomplete or invalid means none.
 */
function wantedMilestones(input: NextSendInput): ReminderMilestone[] {
	const { reminder, event, settings } = input;
	if ((reminder && reminder["notify"] !== true) || !settings) return [];
	const version = settings["consentVersion"];
	if (typeof version !== "number" || version <= 0) return [];
	const own = reminder?.["notifyLeadMin"];
	const startingLeadMin = own ?? settings["startingLeadMin"];
	const expiringLeadMin = own ?? settings["expiringLeadMin"];
	const timeZone = settings["timeZone"];
	if (!isLeadTime(startingLeadMin) || !isLeadTime(expiringLeadMin)) return [];
	if (!isTimeZone(timeZone)) return [];
	const leads = { startingLeadMin, expiringLeadMin };
	return reminderMilestones(event, leads, timeZone).filter(
		({ kind }) => settings[kind] === true,
	);
}

/**
 * The document to store, or null when there is nothing pending nor sent. A sent
 * milestone is the same kind at the same instant: moving the event makes a new one.
 */
export function nextSend(input: NextSendInput): ScheduledSend | null {
	const { eventId, userId, sent, now, pending } = input;
	const wasSent = ({ kind, at }: ReminderMilestone) =>
		sent.some((s) => s.kind === kind && s.at.getTime() === at.getTime());
	const wanted = wantedMilestones(input);
	const pendingAt = pending?.nextSendAt;
	// A stored pending instant that passed stays pending while it is still
	// wanted and unsent: the sender claims it on its next run.
	if (
		pending?.kind &&
		pendingAt &&
		pendingAt <= now &&
		!wasSent({ kind: pending.kind, at: pendingAt }) &&
		wanted.some(
			(m) => m.kind === pending.kind && m.at.getTime() === pendingAt.getTime(),
		)
	) {
		return {
			eventId,
			userId,
			kind: pending.kind,
			nextSendAt: pending.nextSendAt,
			sent,
		};
	}
	const next = wanted.find(
		(milestone) => milestone.at > now && !wasSent(milestone),
	);
	if (!next && sent.length === 0) return null;
	return {
		eventId,
		userId,
		kind: next?.kind ?? null,
		nextSendAt: next?.at ?? null,
		sent,
	};
}

/** A Firestore Timestamp (or anything with `toDate`) as a Date. */
export const toDate = (value: unknown): Date | undefined => {
	if (value instanceof Date) return value;
	const stamp = value as { toDate?: () => Date } | null | undefined;
	return typeof stamp?.toDate === "function" ? stamp.toDate() : undefined;
};

/** History must never be dropped silently: a bad entry fails the run. */
const readSent = (value: unknown): ReminderMilestone[] => {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new Error("Invalid scheduledSends.sent");
	return value.map((entry: Data) => {
		const kind = entry["kind"];
		const at = toDate(entry["at"]);
		if ((kind !== "starting" && kind !== "expiring") || !at) {
			throw new Error("Invalid scheduledSends.sent entry");
		}
		return { kind, at };
	});
};

/** Only members of the event get alerts about it. */
export const isMember = (event: Data, userId: string): boolean => {
	const members = event["memberIds"];
	return Array.isArray(members) && members.includes(userId);
};

export interface SendState {
	input: NextSendInput;
	stored: Data | undefined;
}

/** What `nextSend` needs for one person, or undefined if the event is gone. */
export async function readSendState(
	eventId: string,
	userId: string,
	deps: ScheduleDeps,
): Promise<SendState | undefined> {
	const event = await deps.getEvent(eventId);
	if (!event) return undefined;
	const reminder = await deps.getReminder(eventId, userId);
	const settings = await deps.getSettings(userId);
	requireTimeZone(settings, userId);
	const stored = await deps.getSend(`${eventId}_${userId}`);
	const input = {
		eventId,
		userId,
		// A missing reminder means "notify", so a non-member is silenced explicitly.
		reminder: isMember(event, userId) ? reminder : { notify: false },
		event: {
			startDate: toDate(event["startDate"]),
			endDate: toDate(event["endDate"]),
			allDay: event["allDay"] !== false,
			timeZone:
				typeof event["timeZone"] === "string" ? event["timeZone"] : undefined,
		},
		settings,
		sent: readSent(stored?.["sent"]),
		now: deps.now(),
		pending: {
			kind: (stored?.["kind"] as ReminderMilestone["kind"] | null) ?? null,
			nextSendAt: toDate(stored?.["nextSendAt"]) ?? null,
		},
	};
	return { input, stored };
}

export async function handleReminderWritten(
	eventId: string,
	userId: string,
	deps: ScheduleDeps,
): Promise<void> {
	const state = await readSendState(eventId, userId, deps);
	if (!state) return;
	const sendId = `${eventId}_${userId}`;
	const send = nextSend(state.input);
	if (send) await deps.saveSend(sendId, send);
	else if (state.stored) await deps.deleteSend(sendId);
}

/** The valid ids, each one once. */
const uniqueIds = (values: readonly unknown[]): string[] => [
	...new Set(
		values.filter((id): id is string => typeof id === "string" && id !== ""),
	),
];

/** Cleans up after who left, then recalculates every member (HU-1071). */
export async function handleEventWritten(
	eventId: string,
	deps: ScheduleDeps,
	inScope: PersonScope = (run) => run(deps),
): Promise<void> {
	await deps.removeStale?.(eventId);
	const members = (await deps.getEvent(eventId))?.["memberIds"];
	if (!Array.isArray(members)) return;
	for (const userId of uniqueIds(members)) {
		await inScope((scoped) => handleReminderWritten(eventId, userId, scoped));
	}
}

/** Recalculates every alert of the person whose settings changed (HU-1062). */
export async function handleSettingsWritten(
	userId: string,
	deps: SettingsScheduleDeps,
	inScope: PersonScope = (run) => run(deps),
): Promise<void> {
	const reminders = await deps.listUserReminders(userId);
	const eventIds = uniqueIds([
		...(await deps.listUserEventIds(userId)),
		// A reminder of an event the person left still has a send to drop.
		...reminders.map((reminder) => reminder["eventId"]),
	]);
	for (const eventId of eventIds) {
		await inScope((scoped) => handleReminderWritten(eventId, userId, scoped));
	}
}
