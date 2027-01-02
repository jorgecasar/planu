/**
 * Shared push sender that purges dead FCM tokens as it sends (HU-1019). Token
 * values are credentials of a device: they never reach the log.
 */

import { logger } from "firebase-functions";

/** FCM's limit of tokens per multicast call. */
const BATCH_SIZE = 500;

const DEAD_TOKEN_CODES: ReadonlySet<string> = new Set([
	"messaging/registration-token-not-registered",
	"messaging/invalid-registration-token",
]);

export interface PushMessage {
	tokens: string[];
	notification: { title: string; body: string };
	data?: Record<string, string>;
}

interface PushResponse {
	success: boolean;
	error?: { code?: string };
}

interface PushBatchResponse {
	responses: PushResponse[];
	successCount: number;
}

export interface SendPushDeps {
	messaging: {
		sendEachForMulticast(message: PushMessage): Promise<PushBatchResponse>;
	};
	deletePushToken(token: string): Promise<void>;
	logError?: (message: string, error: Error) => void;
}

/**
 * `invalid-argument` also means "bad payload", so it only blames the token when
 * the same payload got through to another one.
 */
const isDeadToken = (
	code: string | undefined,
	someSucceeded: boolean,
): boolean => {
	if (code === undefined) return false;
	if (code === "messaging/invalid-argument") return someSucceeded;
	return DEAD_TOKEN_CODES.has(code);
};

/** The thrown value may quote the token, so only its error code is logged. */
const deleteFailure = (cause: unknown): Error => {
	const code = (cause as { code?: unknown } | null | undefined)?.code;
	return new Error(`delete failed with code ${Number(code) || "unknown"}`);
};

async function deleteDeadToken(
	token: string,
	{ deletePushToken, logError = logger.error }: SendPushDeps,
): Promise<void> {
	try {
		await deletePushToken(token);
	} catch (cause) {
		logError("Could not delete a dead push token", deleteFailure(cause));
	}
}

async function sendBatch(
	message: PushMessage,
	deps: SendPushDeps,
): Promise<void> {
	const { responses, successCount } =
		await deps.messaging.sendEachForMulticast(message);
	const dead = message.tokens.filter((_, index) =>
		isDeadToken(responses[index]?.error?.code, successCount > 0),
	);
	await Promise.all(dead.map((token) => deleteDeadToken(token, deps)));
}

export async function sendPushWithCleanup(
	message: PushMessage,
	deps: SendPushDeps,
): Promise<void> {
	const tokens = message.tokens.filter((token) => token.trim() !== "");
	for (let start = 0; start < tokens.length; start += BATCH_SIZE) {
		const batch = tokens.slice(start, start + BATCH_SIZE);
		await sendBatch({ ...message, tokens: batch }, deps);
	}
}
