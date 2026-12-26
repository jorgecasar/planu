import { describe, expect, it, vi } from "vitest";

/**
 * Contract for HU-1019: shared push sender that purges invalid FCM tokens.
 *
 * Public interface fixed by these tests:
 * - `./send-push.js` exports `sendPushWithCleanup(message, deps)`.
 * - `message` is a multicast payload with `tokens`, `notification`, and
 *   optional `data` / platform options.
 * - `deps` injects:
 *   - `messaging.sendEachForMulticast(message)` returning a Firebase
 *     `BatchResponse`-shaped object (`responses`, `successCount`, `failureCount`),
 *   - `deletePushToken(token)` deleting the corresponding `pushTokens` document(s),
 *   - optional `logError(message, error)` recording failed deletes without
 *     ever leaking any token value.
 * - Tokens are sent in batches of at most 500 per `sendEachForMulticast` call.
 * - Response error codes `messaging/registration-token-not-registered` and
 *   `messaging/invalid-registration-token` always delete the token.
 * - `messaging/invalid-argument` deletes the token only when at least one
 *   other token in the same batch succeeded (a bad payload never wipes all).
 * - Any other error keeps the token. A failing delete is logged and does not
 *   fail the send or prevent deleting other invalid tokens.
 */

interface PushMulticastMessage {
	tokens: string[];
	notification: {
		title: string;
		body: string;
	};
	data?: Record<string, string>;
}

interface PushSendResponse {
	success: boolean;
	error?: { code?: string };
}

interface PushBatchResponse {
	responses: PushSendResponse[];
	successCount: number;
	failureCount: number;
}

interface SendPushDeps {
	messaging: {
		sendEachForMulticast(
			message: PushMulticastMessage,
		): Promise<PushBatchResponse>;
	};
	deletePushToken(token: string): Promise<void>;
	logError?: (message: string, error: Error) => void;
}

interface SendPushModule {
	sendPushWithCleanup(
		message: PushMulticastMessage,
		deps: SendPushDeps,
	): Promise<unknown>;
}

const SEND_PUSH_MODULE_PATH: string = "./send-push.js";

const MARKER_TITLE = "Planu";
const MARKER_BODY = "Tienes una invitación nueva";
const MARKER_INVITE_ID = "MARKER_INVITE_ID_1019";

const MARKER_DEVICE_OK = "MARKER_DEVICE_OK";
const MARKER_DEVICE_OK_2 = "MARKER_DEVICE_OK_2";
const MARKER_DEVICE_UNREG = "MARKER_DEVICE_UNREG";
const MARKER_DEVICE_INVALID = "MARKER_DEVICE_INVALID";
const MARKER_DEVICE_BAD_ARG = "MARKER_DEVICE_BAD_ARG";
const MARKER_DEVICE_BAD_ARG_2 = "MARKER_DEVICE_BAD_ARG_2";

function batchResponse(responses: PushSendResponse[]): PushBatchResponse {
	const successCount = responses.filter((item) => item.success).length;
	return {
		responses,
		successCount,
		failureCount: responses.length - successCount,
	};
}

function makeMessage(
	tokens: string[],
	data?: Record<string, string>,
): PushMulticastMessage {
	return {
		tokens,
		notification: { title: MARKER_TITLE, body: MARKER_BODY },
		...(data ? { data } : {}),
	};
}

function createDeps(
	responder: (message: PushMulticastMessage) => PushBatchResponse,
	deleteImpl: (token: string) => Promise<void> = async () => {},
) {
	const sendEachForMulticast = vi.fn(
		async (message: PushMulticastMessage): Promise<PushBatchResponse> =>
			responder(message),
	);
	const deletePushToken = vi.fn(deleteImpl);
	const logError = vi.fn((_message: string, _error: Error) => {});
	return {
		messaging: { sendEachForMulticast },
		deletePushToken,
		logError,
	};
}

describe("sendPushWithCleanup", () => {
	it("sends the message as given and deletes nothing when all tokens succeed", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps((message) =>
			batchResponse(message.tokens.map(() => ({ success: true }))),
		);

		await sendPushWithCleanup(
			makeMessage([MARKER_DEVICE_OK, MARKER_DEVICE_OK_2], {
				inviteId: MARKER_INVITE_ID,
			}),
			deps,
		);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		expect(deps.messaging.sendEachForMulticast.mock.calls[0]?.[0]).toEqual({
			tokens: [MARKER_DEVICE_OK, MARKER_DEVICE_OK_2],
			notification: { title: MARKER_TITLE, body: MARKER_BODY },
			data: { inviteId: MARKER_INVITE_ID },
		});
		expect(deps.deletePushToken).not.toHaveBeenCalled();
		expect(deps.logError).not.toHaveBeenCalled();
	});

	it("deletes unregistered and invalid registration tokens while keeping succeeded ones", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps(() =>
			batchResponse([
				{ success: true },
				{
					success: false,
					error: { code: "messaging/registration-token-not-registered" },
				},
				{
					success: false,
					error: { code: "messaging/invalid-registration-token" },
				},
			]),
		);

		await sendPushWithCleanup(
			makeMessage([
				MARKER_DEVICE_OK,
				MARKER_DEVICE_UNREG,
				MARKER_DEVICE_INVALID,
			]),
			deps,
		);

		expect(deps.deletePushToken).toHaveBeenCalledTimes(2);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_UNREG);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_INVALID);
		expect(deps.deletePushToken).not.toHaveBeenCalledWith(MARKER_DEVICE_OK);
	});

	it("deletes messaging/invalid-argument when another token in the same batch succeeded", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps(() =>
			batchResponse([
				{ success: true },
				{
					success: false,
					error: { code: "messaging/invalid-argument" },
				},
			]),
		);

		await sendPushWithCleanup(
			makeMessage([MARKER_DEVICE_OK, MARKER_DEVICE_BAD_ARG]),
			deps,
		);

		expect(deps.deletePushToken).toHaveBeenCalledTimes(1);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_BAD_ARG);
		expect(deps.deletePushToken).not.toHaveBeenCalledWith(MARKER_DEVICE_OK);
	});

	it("keeps messaging/invalid-argument when no token in the same batch succeeded, but still deletes definitively invalid tokens", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps(() =>
			batchResponse([
				{
					success: false,
					error: { code: "messaging/invalid-argument" },
				},
				{
					success: false,
					error: { code: "messaging/invalid-argument" },
				},
				{
					success: false,
					error: { code: "messaging/registration-token-not-registered" },
				},
				{
					success: false,
					error: { code: "messaging/invalid-registration-token" },
				},
			]),
		);

		await sendPushWithCleanup(
			makeMessage([
				MARKER_DEVICE_BAD_ARG,
				MARKER_DEVICE_BAD_ARG_2,
				MARKER_DEVICE_UNREG,
				MARKER_DEVICE_INVALID,
			]),
			deps,
		);

		expect(deps.deletePushToken).toHaveBeenCalledTimes(2);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_UNREG);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_INVALID);
		expect(deps.deletePushToken).not.toHaveBeenCalledWith(
			MARKER_DEVICE_BAD_ARG,
		);
		expect(deps.deletePushToken).not.toHaveBeenCalledWith(
			MARKER_DEVICE_BAD_ARG_2,
		);
	});

	it("keeps tokens for every non-invalid FCM error code and missing error codes", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const devices = [
			"MARKER_DEVICE_INTERNAL",
			"MARKER_DEVICE_UNAVAILABLE",
			"MARKER_DEVICE_QUOTA",
			"MARKER_DEVICE_RATE",
			"MARKER_DEVICE_CREDENTIAL",
			"MARKER_DEVICE_UNKNOWN",
			"MARKER_DEVICE_NO_CODE",
			"MARKER_DEVICE_NO_ERROR",
		];
		const deps = createDeps(() =>
			batchResponse([
				{ success: false, error: { code: "messaging/internal-error" } },
				{ success: false, error: { code: "messaging/server-unavailable" } },
				{ success: false, error: { code: "messaging/quota-exceeded" } },
				{ success: false, error: { code: "messaging/message-rate-exceeded" } },
				{ success: false, error: { code: "messaging/mismatched-credential" } },
				{ success: false, error: { code: "messaging/unknown-error" } },
				{ success: false, error: {} },
				{ success: false },
			]),
		);

		await sendPushWithCleanup(makeMessage(devices), deps);

		expect(deps.deletePushToken).not.toHaveBeenCalled();
	});

	it("logs a failing delete without failing the send, continues deleting others, and omits token values from logs", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps(
			() =>
				batchResponse([
					{ success: true },
					{
						success: false,
						error: { code: "messaging/registration-token-not-registered" },
					},
					{
						success: false,
						error: { code: "messaging/invalid-registration-token" },
					},
				]),
			async (device) => {
				if (device === MARKER_DEVICE_UNREG) {
					throw new Error(`delete failed for ${MARKER_DEVICE_UNREG}`);
				}
			},
		);

		let threw = false;
		try {
			await sendPushWithCleanup(
				makeMessage([
					MARKER_DEVICE_OK,
					MARKER_DEVICE_UNREG,
					MARKER_DEVICE_INVALID,
				]),
				deps,
			);
		} catch {
			threw = true;
		}

		expect(threw).toBe(false);

		expect(deps.deletePushToken).toHaveBeenCalledTimes(2);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_UNREG);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_INVALID);
		expect(deps.logError).toHaveBeenCalledTimes(1);
		const logged = JSON.stringify(
			deps.logError.mock.calls.map(([msg, err]) => [
				msg,
				err instanceof Error ? [err.message, err.stack] : err,
			]),
		);
		expect(logged).not.toContain(MARKER_DEVICE_UNREG);
		expect(logged).not.toContain(MARKER_DEVICE_INVALID);
		expect(logged).not.toContain(MARKER_DEVICE_OK);
	});

	it("omits token values from logs when a failing delete throws a non-Error value", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps(
			() =>
				batchResponse([
					{
						success: false,
						error: { code: "messaging/registration-token-not-registered" },
					},
				]),
			async () => {
				throw `raw failure ${MARKER_DEVICE_UNREG}`;
			},
		);

		await sendPushWithCleanup(makeMessage([MARKER_DEVICE_UNREG]), deps);

		expect(deps.logError).toHaveBeenCalledTimes(1);
		const logged = JSON.stringify(
			deps.logError.mock.calls.map(([msg, err]) => [
				msg,
				err instanceof Error ? [err.message, err.stack] : err,
			]),
		);
		expect(logged).not.toContain(MARKER_DEVICE_UNREG);
	});

	it("splits more than 500 tokens into batches of at most 500 and deletes the exact invalid token from later batches", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const devices = Array.from(
			{ length: 1001 },
			(_, index) => `MARKER_DEVICE_${index}`,
		);
		const target = devices[1000] as string;
		const deps = createDeps((message) => {
			if (message.tokens.includes(target)) {
				return batchResponse(
					message.tokens.map((device) =>
						device === target
							? {
									success: false,
									error: {
										code: "messaging/registration-token-not-registered",
									},
								}
							: { success: true },
					),
				);
			}
			return batchResponse(message.tokens.map(() => ({ success: true })));
		});

		await sendPushWithCleanup(
			makeMessage(devices, { inviteId: MARKER_INVITE_ID }),
			deps,
		);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(3);
		expect(
			deps.messaging.sendEachForMulticast.mock.calls[0]?.[0].tokens,
		).toHaveLength(500);
		expect(
			deps.messaging.sendEachForMulticast.mock.calls[1]?.[0].tokens,
		).toHaveLength(500);
		expect(
			deps.messaging.sendEachForMulticast.mock.calls[2]?.[0].tokens,
		).toHaveLength(1);
		expect(deps.messaging.sendEachForMulticast.mock.calls[2]?.[0].data).toEqual(
			{
				inviteId: MARKER_INVITE_ID,
			},
		);
		expect(
			deps.messaging.sendEachForMulticast.mock.calls[2]?.[0].notification,
		).toEqual({ title: MARKER_TITLE, body: MARKER_BODY });
		expect(deps.deletePushToken).toHaveBeenCalledTimes(1);
		expect(deps.deletePushToken).toHaveBeenCalledWith(target);
	});

	it("evaluates messaging/invalid-argument per batch, not across batches", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const devices = Array.from(
			{ length: 501 },
			(_, index) => `MARKER_DEVICE_${index}`,
		);
		const lastDevice = devices[500] as string;
		const deps = createDeps((message) => {
			if (message.tokens.length === 1) {
				return batchResponse([
					{
						success: false,
						error: { code: "messaging/invalid-argument" },
					},
				]);
			}
			return batchResponse(message.tokens.map(() => ({ success: true })));
		});

		await sendPushWithCleanup(makeMessage(devices), deps);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(2);
		expect(deps.deletePushToken).not.toHaveBeenCalledWith(lastDevice);
		expect(deps.deletePushToken).not.toHaveBeenCalled();
	});

	it("does not call sendEachForMulticast or deletePushToken for empty or blank token lists", async () => {
		const modulePromise = import(SEND_PUSH_MODULE_PATH);
		await expect(modulePromise).resolves.toHaveProperty("sendPushWithCleanup");
		const { sendPushWithCleanup } = (await modulePromise) as SendPushModule;
		const deps = createDeps((message) =>
			batchResponse(message.tokens.map(() => ({ success: true }))),
		);

		await sendPushWithCleanup(makeMessage([]), deps);
		await sendPushWithCleanup(makeMessage(["", "   "]), deps);

		expect(deps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(deps.deletePushToken).not.toHaveBeenCalled();
	});
});
