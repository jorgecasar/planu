/**
 * Sends the due alerts (HU-1020): one generic push per person and run. Each
 * milestone is claimed in `sent` before pushing, so it is never sent twice; a
 * failed push is therefore lost, not repeated.
 */

import { asError } from "./log-error.js";
import {
	handleReminderWritten,
	nextSend,
	type PersonScope,
	readSendState,
	type ScheduleDeps,
	toDate,
} from "./schedule-sends.js";
import { type SendPushDeps, sendPushWithCleanup } from "./send-push.js";

type Data = Record<string, unknown>;

/** Generic on purpose: a lock screen is not a private place. */
const ALERT_NOTICE = {
	title: "Planu",
	body: "Tienes avisos de tus planes",
} as const;

export interface SendAlertsDeps extends SendPushDeps {
	listDueSends(now: Date): Promise<readonly Data[]>;
	/** One transaction per document. */
	inScope: PersonScope;
	listPushTokens(uid: string): Promise<readonly string[]>;
	logError(message: string, error: Error): void;
	now(): Date;
}

/**
 * Records the stored milestone as sent and schedules the next one, only if it is
 * still due and wanted. Otherwise recalculates or deletes, and returns false.
 * When claimed, returns the milestone kind the push must carry.
 */
async function claimDue(
	eventId: string,
	userId: string,
	deps: ScheduleDeps,
): Promise<{ kind: string } | false> {
	const sendId = `${eventId}_${userId}`;
	const state = await readSendState(eventId, userId, deps);
	if (!state) {
		await deps.deleteSend(sendId);
		return false;
	}
	const { input, stored } = state;
	const at = toDate(stored?.["nextSendAt"]);
	// The list may be stale: another run can have claimed it already.
	if (!at || at > input.now) return false;
	// Asking from just before it tells whether that milestone is still wanted.
	const wanted = nextSend({ ...input, now: new Date(at.getTime() - 1) });
	if (!wanted?.kind || wanted.nextSendAt?.getTime() !== at.getTime()) {
		await handleReminderWritten(eventId, userId, deps);
		return false;
	}
	const sent = [...input.sent, { kind: wanted.kind, at }];
	const next = nextSend({ ...input, sent });
	if (!next) return false;
	await deps.saveSend(sendId, next);
	return { kind: wanted.kind };
}

/** The claimed event and its kind, undefined when nothing is due. */
async function claim(
	send: Data,
	deps: SendAlertsDeps,
): Promise<{ eventId: string; kind: string } | undefined> {
	const { eventId, userId } = send;
	if (typeof eventId !== "string" || typeof userId !== "string") {
		throw new Error("Invalid scheduledSends document");
	}
	const result: { value: { kind: string } | false } = { value: false };
	await deps.inScope(async (scoped) => {
		result.value = await claimDue(eventId, userId, scoped);
	});
	const claimed = result.value;
	if (!claimed) return undefined;
	return { eventId, kind: claimed.kind };
}

type Claimed = { eventId: string; kind: string };

async function push(
	userId: string,
	claimed: readonly Claimed[],
	deps: SendAlertsDeps,
): Promise<void> {
	const tokens = [...(await deps.listPushTokens(userId))];
	const count = claimed.length;
	const [first] = claimed;
	const allSameKind = claimed.every((c) => c.kind === first?.kind);
	const data: Record<string, string> = {};
	if (count === 1 && first) {
		data["kind"] = first.kind;
		data["eventId"] = first.eventId;
	} else {
		data["count"] = String(count);
		if (allSameKind && first) data["kind"] = first.kind;
	}
	await sendPushWithCleanup(
		{
			tokens,
			notification: { ...ALERT_NOTICE },
			data,
		},
		deps,
	);
}

/** Pushes whatever could be claimed, then throws if anything failed. */
async function alertPerson(
	userId: unknown,
	sends: readonly Data[],
	deps: SendAlertsDeps,
): Promise<void> {
	const results = await Promise.allSettled(
		sends.map((send) => claim(send, deps)),
	);
	const claimed = results.flatMap((result) =>
		result.status === "fulfilled" && result.value ? [result.value] : [],
	);
	if (claimed.length > 0) await push(String(userId), claimed, deps);
	const failed = results.find((result) => result.status === "rejected");
	if (failed) throw failed.reason;
}

export async function handleSendAlerts(deps: SendAlertsDeps): Promise<void> {
	const due = await deps.listDueSends(deps.now());
	const people = Map.groupBy(due, (send) => send["userId"]);
	const results = await Promise.allSettled(
		[...people].map(([userId, sends]) => alertPerson(userId, sends, deps)),
	);
	const failures = results.filter((result) => result.status === "rejected");
	for (const { reason } of failures) {
		deps.logError("Could not send a person's alerts", asError(reason));
	}
	if (failures.length > 0) {
		throw new Error(`Alerts failed for ${failures.length} people`);
	}
}
