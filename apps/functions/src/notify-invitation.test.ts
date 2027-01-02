import { describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-895 and HU-958: sending a generic push notification when an
 * invitation is created in `eventInvites/{inviteId}`.
 *
 * Public interface fixed by these tests:
 * - `./notify-invitation.js` exports `handleInvitationCreated(invite, deps, inviteId?)`
 *   where `invite` is the created document data (`Record<string, unknown> | undefined`),
 *   `deps` injects `getSettings(uid)`, `listPushTokens(uid)` and
 *   `messaging.sendEachForMulticast(message)`, and `inviteId` is the created
 *   document id (`event.params.inviteId` in `onInvitationCreated`).
 * - When `inviteId` is a non-empty string, `sendEachForMulticast` includes
 *   `data: { inviteId }` with no other keys, while keeping the visible
 *   `notification` generic and without a shared tag or collapse key across
 *   invitations.
 * - `./index.js` exports `onInvitationCreated`, an `onDocumentCreated` trigger
 *   for `eventInvites/{inviteId}` on database `"planu"` in `FUNCTIONS_REGION`.
 */

interface MulticastPayload {
	tokens: string[];
	notification?: {
		title?: string;
		body?: string;
	};
	data?: Record<string, string>;
	webpush?: {
		headers?: Record<string, string>;
		notification?: {
			tag?: string;
		};
	};
	android?: {
		collapseKey?: string;
		notification?: {
			tag?: string;
		};
	};
	apns?: {
		headers?: Record<string, string>;
	};
}

interface BatchSendResult {
	responses: Array<{ success: boolean; error?: { code?: string } }>;
	successCount: number;
	failureCount: number;
}

interface NotifyInvitationDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	reserveNotice(invitedBy: string, inviteeUid: string): Promise<boolean>;
	messaging: {
		sendEachForMulticast(message: MulticastPayload): Promise<BatchSendResult>;
	};
	deletePushToken?: (token: string) => Promise<void>;
	logError?: (message: string, error: Error) => void;
}

interface NotifyInvitationModule {
	handleInvitationCreated(
		invite: Record<string, unknown> | undefined,
		deps: NotifyInvitationDeps,
		inviteId?: string,
	): Promise<unknown>;
}

interface EndpointShape {
	region?: string[];
	eventTrigger?: {
		eventType?: string;
		eventFilters?: {
			database?: string;
		};
		eventFilterPathPatterns?: {
			document?: string;
		};
	};
}

const NOTIFY_MODULE_PATH: string = "./notify-invitation.js";
const INDEX_MODULE_PATH: string = "./index.js";

const GENERIC_BODY_PATTERN = /^Tienes una invitaci[oó]n nueva$/;

const MARKER_INVITEE_UID = "MARKER_INVITEE_UID_77";
const MARKER_INVITER_UID = "MARKER_INVITER_UID_55";
const MARKER_INVITER_NAME = "MARKER_INVITER_DISPLAY_NAME";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_99";
const MARKER_EVENT_TITLE = "MARKER_PRIVATE_DINNER_TITLE";
const MARKER_EVENT_LOCATION = "MARKER_HOME_STREET_42";
const MARKER_INVITEE_EMAIL = "marker.invitee@example.invalid";
const MARKER_DEVICE_ALPHA = "MARKER_DEVICE_ALPHA";
const MARKER_DEVICE_BETA = "MARKER_DEVICE_BETA";
const MARKER_INVITE_ID_ALPHA = "MARKER_INVITE_ID_ALPHA";
const MARKER_INVITE_ID_BETA = "MARKER_INVITE_ID_BETA";

async function loadNotifyInvitation(): Promise<NotifyInvitationModule> {
	return (await import(NOTIFY_MODULE_PATH)) as NotifyInvitationModule;
}

function pendingInvite(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		eventId: MARKER_EVENT_ID,
		eventTitle: MARKER_EVENT_TITLE,
		eventLocation: MARKER_EVENT_LOCATION,
		inviteeUid: MARKER_INVITEE_UID,
		inviteeEmail: MARKER_INVITEE_EMAIL,
		invitedBy: MARKER_INVITER_UID,
		invitedByName: MARKER_INVITER_NAME,
		role: "editor",
		status: "pending",
		decidedAt: null,
		...over,
	};
}

function consentedSettings(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		invitations: true,
		expiring: false,
		starting: false,
		expiringLeadMin: 2880,
		startingLeadMin: 1440,
		consentVersion: 1,
		...over,
	};
}

function createDeps(
	over: {
		settings?: Record<string, unknown> | undefined;
		devices?: readonly string[];
		allowNotice?: boolean;
	} = {},
) {
	const settings = "settings" in over ? over.settings : consentedSettings();
	const devices = over.devices ?? [MARKER_DEVICE_ALPHA];
	const allowNotice = over.allowNotice ?? true;
	const getSettings = vi.fn(async (_uid: string) => settings);
	const listPushTokens = vi.fn(async (_uid: string) => devices);
	const reserveNotice = vi.fn(
		async (_invitedBy: string, _inviteeUid: string) => allowNotice,
	);
	const sendEachForMulticast = vi.fn(
		async (message: MulticastPayload): Promise<BatchSendResult> => ({
			responses: message.tokens.map(() => ({ success: true })),
			successCount: message.tokens.length,
			failureCount: 0,
		}),
	);
	return {
		getSettings,
		listPushTokens,
		reserveNotice,
		messaging: { sendEachForMulticast },
	};
}

describe("handleInvitationCreated", () => {
	it("sends a generic notification when the invitee enabled invitations and has a push token", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ devices: [MARKER_DEVICE_ALPHA] });

		await handleInvitationCreated(pendingInvite(), deps);

		expect(deps.getSettings).toHaveBeenCalledWith(MARKER_INVITEE_UID);
		expect(deps.listPushTokens).toHaveBeenCalledWith(MARKER_INVITEE_UID);
		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		expect(sent?.tokens).toEqual([MARKER_DEVICE_ALPHA]);
		expect(sent?.notification?.body).toMatch(GENERIC_BODY_PATTERN);
		expect(sent?.notification?.title?.trim().length).toBeGreaterThan(0);
	});

	it("sends to every registered push token of the invitee", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({
			devices: [MARKER_DEVICE_ALPHA, MARKER_DEVICE_BETA],
		});

		await handleInvitationCreated(pendingInvite(), deps);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		expect(sent?.tokens).toEqual([MARKER_DEVICE_ALPHA, MARKER_DEVICE_BETA]);
		expect(sent?.notification?.body).toMatch(GENERIC_BODY_PATTERN);
	});

	it("never includes inviter, event or personal data in the notification payload", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ devices: [MARKER_DEVICE_ALPHA] });

		await handleInvitationCreated(pendingInvite(), deps);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		expect(sent).toBeDefined();
		const content = {
			notification: sent?.notification,
			data: sent?.data,
			webpush: sent?.webpush,
		};
		const serialised = JSON.stringify(content);
		expect(sent?.notification?.body).toMatch(GENERIC_BODY_PATTERN);
		expect(serialised).not.toContain(MARKER_EVENT_ID);
		expect(serialised).not.toContain(MARKER_EVENT_TITLE);
		expect(serialised).not.toContain(MARKER_EVENT_LOCATION);
		expect(serialised).not.toContain(MARKER_INVITEE_UID);
		expect(serialised).not.toContain(MARKER_INVITEE_EMAIL);
		expect(serialised).not.toContain(MARKER_INVITER_UID);
		expect(serialised).not.toContain(MARKER_INVITER_NAME);
		expect(serialised).not.toContain("editor");
	});

	it("does not send when the invitee has no notificationSettings document", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ settings: undefined });

		await handleInvitationCreated(pendingInvite(), deps);

		expect(deps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("does not send when notificationSettings.invitations is false or not a boolean", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const disabledDeps = createDeps({
			settings: consentedSettings({ invitations: false }),
		});
		const malformedDeps = createDeps({
			settings: consentedSettings({ invitations: "true" }),
		});

		await handleInvitationCreated(pendingInvite(), disabledDeps);
		await handleInvitationCreated(pendingInvite(), malformedDeps);

		expect(disabledDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(malformedDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("does not send when consent has not been recorded (consentVersion is 0 or missing)", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const zeroConsentDeps = createDeps({
			settings: consentedSettings({ consentVersion: 0 }),
		});
		const missingConsentDeps = createDeps({
			settings: { invitations: true },
		});

		await handleInvitationCreated(pendingInvite(), zeroConsentDeps);
		await handleInvitationCreated(pendingInvite(), missingConsentDeps);

		expect(
			zeroConsentDeps.messaging.sendEachForMulticast,
		).not.toHaveBeenCalled();
		expect(
			missingConsentDeps.messaging.sendEachForMulticast,
		).not.toHaveBeenCalled();
	});

	it("does not send when the invitee has no registered push tokens", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const emptyDeps = createDeps({ devices: [] });
		const blankDeps = createDeps({ devices: ["", "   "] });

		await handleInvitationCreated(pendingInvite(), emptyDeps);
		await handleInvitationCreated(pendingInvite(), blankDeps);

		expect(emptyDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(blankDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("does not send for missing snapshots, tombstones or non-pending invitations", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps();

		await handleInvitationCreated(undefined, deps);
		await handleInvitationCreated(pendingInvite({ status: "removed" }), deps);
		await handleInvitationCreated(pendingInvite({ status: "accepted" }), deps);
		await handleInvitationCreated(pendingInvite({ status: "declined" }), deps);
		await handleInvitationCreated(pendingInvite({ inviteeUid: "" }), deps);

		expect(deps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("includes only inviteId in data while keeping the visible notification generic (HU-958)", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ devices: [MARKER_DEVICE_ALPHA] });

		await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		expect(sent?.data).toEqual({ inviteId: MARKER_INVITE_ID_ALPHA });
		expect(Object.keys(sent?.data ?? {})).toEqual(["inviteId"]);
		expect(sent?.notification?.body).toMatch(GENERIC_BODY_PATTERN);
		expect(sent?.notification?.title?.trim().length).toBeGreaterThan(0);

		const visible = JSON.stringify(sent?.notification);
		expect(visible).not.toContain(MARKER_INVITE_ID_ALPHA);
		const serialised = JSON.stringify({
			notification: sent?.notification,
			data: sent?.data,
			webpush: sent?.webpush,
		});
		expect(serialised).not.toContain(MARKER_EVENT_ID);
		expect(serialised).not.toContain(MARKER_EVENT_TITLE);
		expect(serialised).not.toContain(MARKER_EVENT_LOCATION);
		expect(serialised).not.toContain(MARKER_INVITEE_UID);
		expect(serialised).not.toContain(MARKER_INVITEE_EMAIL);
		expect(serialised).not.toContain(MARKER_INVITER_UID);
		expect(serialised).not.toContain(MARKER_INVITER_NAME);
		expect(serialised).not.toContain("editor");
	});

	it("keeps separate invitations distinct without a shared collapse tag (HU-958)", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ devices: [MARKER_DEVICE_ALPHA] });

		await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);
		await handleInvitationCreated(pendingInvite(), deps, MARKER_INVITE_ID_BETA);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(2);
		const first = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		const second = deps.messaging.sendEachForMulticast.mock.calls[1]?.[0];

		expect(first?.data).toEqual({ inviteId: MARKER_INVITE_ID_ALPHA });
		expect(second?.data).toEqual({ inviteId: MARKER_INVITE_ID_BETA });

		const sharedWebTag =
			typeof first?.webpush?.notification?.tag === "string" &&
			first.webpush.notification.tag !== "" &&
			first.webpush.notification.tag === second?.webpush?.notification?.tag;
		const sharedTopic =
			typeof first?.webpush?.headers?.["Topic"] === "string" &&
			first.webpush.headers["Topic"] !== "" &&
			first.webpush.headers["Topic"] === second?.webpush?.headers?.["Topic"];
		const sharedCollapseKey =
			typeof first?.android?.collapseKey === "string" &&
			first.android.collapseKey !== "" &&
			first.android.collapseKey === second?.android?.collapseKey;
		const sharedApnsCollapse =
			typeof first?.apns?.headers?.["apns-collapse-id"] === "string" &&
			first.apns.headers["apns-collapse-id"] !== "" &&
			first.apns.headers["apns-collapse-id"] ===
				second?.apns?.headers?.["apns-collapse-id"];

		expect(sharedWebTag).toBe(false);
		expect(sharedTopic).toBe(false);
		expect(sharedCollapseKey).toBe(false);
		expect(sharedApnsCollapse).toBe(false);
	});

	it("omits inviteId from data when none is provided or it is blank (HU-958)", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ devices: [MARKER_DEVICE_ALPHA] });

		await handleInvitationCreated(pendingInvite(), deps, "");
		await handleInvitationCreated(pendingInvite(), deps, "   ");

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(2);
		const first = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		const second = deps.messaging.sendEachForMulticast.mock.calls[1]?.[0];
		expect(first?.data).toBeUndefined();
		expect(second?.data).toBeUndefined();
	});
});

describe("onInvitationCreated trigger", () => {
	it("registers an EU Firestore onDocumentCreated trigger on planu/eventInvites", async () => {
		const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
			string,
			{ __endpoint?: EndpointShape } | undefined
		>;
		const trigger = indexModule["onInvitationCreated"];
		const endpoint = trigger?.__endpoint;

		expect(trigger).toBeDefined();
		expect(endpoint?.region).toEqual([FUNCTIONS_REGION]);
		expect(endpoint?.eventTrigger?.eventType).toBe(
			"google.cloud.firestore.document.v1.created",
		);
		expect(endpoint?.eventTrigger?.eventFilters?.database).toBe("planu");
		expect(endpoint?.eventTrigger?.eventFilterPathPatterns?.document).toMatch(
			/^eventInvites\/\{[^/]+\}$/,
		);
	});
});

describe("handleInvitationCreated — invalid token cleanup (HU-1019)", () => {
	it("deletes unregistered, invalid-registration and per-batch invalid-argument tokens while keeping healthy and transient-error ones", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deviceOk = "MARKER_DEVICE_OK";
		const deviceUnreg = "MARKER_DEVICE_UNREG";
		const deviceInvalid = "MARKER_DEVICE_INVALID";
		const deviceBadArg = "MARKER_DEVICE_BAD_ARG";
		const deviceTempErr = "MARKER_DEVICE_TEMP_ERR";
		const deletePushToken = vi.fn(async (_device: string) => {});
		const logError = vi.fn((_message: string, _error: Error) => {});
		const deps: NotifyInvitationDeps = {
			getSettings: vi.fn(async () => consentedSettings()),
			listPushTokens: vi.fn(async () => [
				deviceOk,
				deviceUnreg,
				deviceInvalid,
				deviceBadArg,
				deviceTempErr,
			]),
			reserveNotice: vi.fn(async () => true),
			messaging: {
				sendEachForMulticast: vi.fn(
					async (): Promise<BatchSendResult> => ({
						responses: [
							{ success: true },
							{
								success: false,
								error: { code: "messaging/registration-token-not-registered" },
							},
							{
								success: false,
								error: { code: "messaging/invalid-registration-token" },
							},
							{
								success: false,
								error: { code: "messaging/invalid-argument" },
							},
							{
								success: false,
								error: { code: "messaging/internal-error" },
							},
						],
						successCount: 1,
						failureCount: 4,
					}),
				),
			},
			deletePushToken,
			logError,
		};

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("sent");
		expect(deletePushToken).toHaveBeenCalledTimes(3);
		expect(deletePushToken).toHaveBeenCalledWith(deviceUnreg);
		expect(deletePushToken).toHaveBeenCalledWith(deviceInvalid);
		expect(deletePushToken).toHaveBeenCalledWith(deviceBadArg);
		expect(deletePushToken).not.toHaveBeenCalledWith(deviceOk);
		expect(deletePushToken).not.toHaveBeenCalledWith(deviceTempErr);
	});

	it("keeps invalid-argument tokens when no token in the batch succeeded, while still deleting unregistered ones", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deviceBadArg = "MARKER_DEVICE_BAD_ARG";
		const deviceUnreg = "MARKER_DEVICE_UNREG";
		const deletePushToken = vi.fn(async (_device: string) => {});
		const deps: NotifyInvitationDeps = {
			getSettings: vi.fn(async () => consentedSettings()),
			listPushTokens: vi.fn(async () => [deviceBadArg, deviceUnreg]),
			reserveNotice: vi.fn(async () => true),
			messaging: {
				sendEachForMulticast: vi.fn(
					async (): Promise<BatchSendResult> => ({
						responses: [
							{
								success: false,
								error: { code: "messaging/invalid-argument" },
							},
							{
								success: false,
								error: { code: "messaging/registration-token-not-registered" },
							},
						],
						successCount: 0,
						failureCount: 2,
					}),
				),
			},
			deletePushToken,
		};

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("sent");
		expect(deletePushToken).toHaveBeenCalledTimes(1);
		expect(deletePushToken).toHaveBeenCalledWith(deviceUnreg);
		expect(deletePushToken).not.toHaveBeenCalledWith(deviceBadArg);
	});

	it("logs a failing delete without token values and still returns sent", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deviceUnreg = "MARKER_DEVICE_UNREG";
		const deviceInvalid = "MARKER_DEVICE_INVALID";
		const deletePushToken = vi.fn(async (device: string) => {
			if (device === deviceUnreg) {
				throw new Error(`cannot delete ${deviceUnreg}`);
			}
		});
		const logError = vi.fn((_message: string, _error: Error) => {});
		const deps: NotifyInvitationDeps = {
			getSettings: vi.fn(async () => consentedSettings()),
			listPushTokens: vi.fn(async () => [deviceUnreg, deviceInvalid]),
			reserveNotice: vi.fn(async () => true),
			messaging: {
				sendEachForMulticast: vi.fn(
					async (): Promise<BatchSendResult> => ({
						responses: [
							{
								success: false,
								error: { code: "messaging/registration-token-not-registered" },
							},
							{
								success: false,
								error: { code: "messaging/invalid-registration-token" },
							},
						],
						successCount: 0,
						failureCount: 2,
					}),
				),
			},
			deletePushToken,
			logError,
		};

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("sent");
		expect(deletePushToken).toHaveBeenCalledTimes(2);
		expect(deletePushToken).toHaveBeenCalledWith(deviceInvalid);
		expect(logError).toHaveBeenCalledTimes(1);
		const logged = JSON.stringify(
			logError.mock.calls.map(([msg, err]) => [
				msg,
				err instanceof Error ? [err.message, err.stack] : err,
			]),
		);
		expect(logged).not.toContain(deviceUnreg);
		expect(logged).not.toContain(deviceInvalid);
	});

	it("sends more than 500 invitation tokens in batches and cleans up invalid ones in later batches", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const devices = Array.from(
			{ length: 502 },
			(_, index) => `MARKER_DEVICE_${index}`,
		);
		const staleDevice = devices[501] as string;
		const deletePushToken = vi.fn(async (_device: string) => {});
		const sendEachForMulticast = vi.fn(
			async (message: MulticastPayload): Promise<BatchSendResult> => {
				const responses = message.tokens.map((device) =>
					device === staleDevice
						? {
								success: false,
								error: { code: "messaging/registration-token-not-registered" },
							}
						: { success: true },
				);
				const successCount = responses.filter((item) => item.success).length;
				return {
					responses,
					successCount,
					failureCount: responses.length - successCount,
				};
			},
		);
		const deps: NotifyInvitationDeps = {
			getSettings: vi.fn(async () => consentedSettings()),
			listPushTokens: vi.fn(async () => devices),
			reserveNotice: vi.fn(async () => true),
			messaging: { sendEachForMulticast },
			deletePushToken,
		};

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("sent");
		expect(sendEachForMulticast).toHaveBeenCalledTimes(2);
		expect(sendEachForMulticast.mock.calls[0]?.[0].tokens).toHaveLength(500);
		expect(sendEachForMulticast.mock.calls[1]?.[0].tokens).toHaveLength(2);
		expect(deletePushToken).toHaveBeenCalledTimes(1);
		expect(deletePushToken).toHaveBeenCalledWith(staleDevice);
	});

	it("delegates sending and token cleanup to sendPushWithCleanup from ./send-push.js", async () => {
		const sendPushWithCleanup = vi.fn(
			async (_message: MulticastPayload, _deps: unknown) => undefined,
		);
		vi.resetModules();
		vi.doMock("./send-push.js", () => ({ sendPushWithCleanup }));
		try {
			const { handleInvitationCreated } = await loadNotifyInvitation();
			const deletePushToken = vi.fn(async (_device: string) => {});
			const logError = vi.fn((_message: string, _error: Error) => {});
			const deps: NotifyInvitationDeps = {
				...createDeps({ devices: [MARKER_DEVICE_ALPHA, MARKER_DEVICE_BETA] }),
				deletePushToken,
				logError,
			};

			const outcome = await handleInvitationCreated(
				pendingInvite(),
				deps,
				MARKER_INVITE_ID_ALPHA,
			);

			expect(outcome).toBe("sent");
			expect(sendPushWithCleanup).toHaveBeenCalledTimes(1);
			const sent = sendPushWithCleanup.mock.calls[0]?.[0];
			expect(sent?.tokens).toEqual([MARKER_DEVICE_ALPHA, MARKER_DEVICE_BETA]);
			expect(sent?.notification?.body).toMatch(GENERIC_BODY_PATTERN);
			expect(sent?.data).toEqual({ inviteId: MARKER_INVITE_ID_ALPHA });
		} finally {
			vi.doUnmock("./send-push.js");
			vi.resetModules();
		}
	});
});

describe("handleInvitationCreated — notice limit (HU-1498)", () => {
	it("reserves a notice for the (invitedBy, inviteeUid) pair and sends when allowed", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ allowNotice: true });

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("sent");
		expect(deps.reserveNotice).toHaveBeenCalledTimes(1);
		expect(deps.reserveNotice).toHaveBeenCalledWith(
			MARKER_INVITER_UID,
			MARKER_INVITEE_UID,
		);
		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
	});

	it("returns limited and sends nothing when reserveNotice returns false", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps({ allowNotice: false });

		const outcome = await handleInvitationCreated(
			pendingInvite(),
			deps,
			MARKER_INVITE_ID_ALPHA,
		);

		expect(outcome).toBe("limited");
		expect(deps.reserveNotice).toHaveBeenCalledTimes(1);
		expect(deps.reserveNotice).toHaveBeenCalledWith(
			MARKER_INVITER_UID,
			MARKER_INVITEE_UID,
		);
		expect(deps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("does not call reserveNotice when the invitation is not pending, lacks consent or has no tokens", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const notPendingDeps = createDeps();
		const noConsentDeps = createDeps({
			settings: consentedSettings({ invitations: false }),
		});
		const noTokensDeps = createDeps({ devices: [] });

		const notPendingOutcome = await handleInvitationCreated(
			pendingInvite({ status: "accepted" }),
			notPendingDeps,
		);
		const noConsentOutcome = await handleInvitationCreated(
			pendingInvite(),
			noConsentDeps,
		);
		const noTokensOutcome = await handleInvitationCreated(
			pendingInvite(),
			noTokensDeps,
		);

		expect(notPendingOutcome).toBe("not-pending");
		expect(noConsentOutcome).toBe("no-consent");
		expect(noTokensOutcome).toBe("no-tokens");
		expect(notPendingDeps.reserveNotice).not.toHaveBeenCalled();
		expect(noConsentDeps.reserveNotice).not.toHaveBeenCalled();
		expect(noTokensDeps.reserveNotice).not.toHaveBeenCalled();
	});

	it("returns not-pending and sends nothing when invitedBy is missing, blank or not a string", async () => {
		const { handleInvitationCreated } = await loadNotifyInvitation();
		const deps = createDeps();

		const missing = await handleInvitationCreated(
			pendingInvite({ invitedBy: undefined }),
			deps,
		);
		const empty = await handleInvitationCreated(
			pendingInvite({ invitedBy: "" }),
			deps,
		);
		const blank = await handleInvitationCreated(
			pendingInvite({ invitedBy: "   " }),
			deps,
		);
		const nonString = await handleInvitationCreated(
			pendingInvite({ invitedBy: 42 }),
			deps,
		);

		expect(missing).toBe("not-pending");
		expect(empty).toBe("not-pending");
		expect(blank).toBe("not-pending");
		expect(nonString).toBe("not-pending");
		expect(deps.getSettings).not.toHaveBeenCalled();
		expect(deps.reserveNotice).not.toHaveBeenCalled();
		expect(deps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});
});

interface RunnableCreatedTrigger {
	run(event: unknown): Promise<void>;
}

describe("onInvitationCreated notice limit wiring (HU-1498)", () => {
	it("allows at most 3 push notices per (invitedBy, inviteeUid) pair in 24 h and resets after 24 h", async () => {
		const start = new Date("2026-06-15T12:00:00.000Z");
		vi.useFakeTimers({ now: start });
		const rateLimits = new Map<
			string,
			{ count: number; expiresAt?: { toDate?: () => Date } }
		>();
		const sendEachForMulticast = vi.fn(
			async (message: MulticastPayload): Promise<BatchSendResult> => ({
				responses: message.tokens.map(() => ({ success: true })),
				successCount: message.tokens.length,
				failureCount: 0,
			}),
		);
		vi.resetModules();
		const actualFirestore = await vi.importActual<
			typeof import("firebase-admin/firestore")
		>("firebase-admin/firestore");
		vi.doMock("firebase-admin/firestore", () => ({
			...actualFirestore,
			getFirestore: () => ({
				collection: (name: string) => ({
					doc: (id: string) => ({
						id,
						_collection: name,
						get: async () => {
							if (name === "notificationSettings") {
								const data = consentedSettings({ timeZone: "Europe/Madrid" });
								return { exists: true, data: () => data };
							}
							return { exists: false, data: () => undefined };
						},
					}),
					where: (field: string, _op: string, _value: string) => ({
						get: async () => {
							if (name === "pushTokens" && field === "userId") {
								return {
									docs: [
										{
											get: (key: string) =>
												key === "token" ? MARKER_DEVICE_ALPHA : undefined,
											ref: { delete: vi.fn(async () => {}) },
										},
									],
								};
							}
							return { docs: [] };
						},
					}),
				}),
				runTransaction: async <T>(
					work: (tx: {
						get: (ref: { id: string }) => Promise<{
							exists: boolean;
							data: () => Record<string, unknown> | undefined;
						}>;
						set: (ref: { id: string }, data: Record<string, unknown>) => void;
					}) => Promise<T>,
				): Promise<T> =>
					work({
						get: async (ref) => {
							// Expired documents are still read until TTL deletion runs.
							const stored = rateLimits.get(ref.id);
							return { exists: stored !== undefined, data: () => stored };
						},
						set: (ref, data) => {
							rateLimits.set(
								ref.id,
								data as {
									count: number;
									expiresAt?: { toDate?: () => Date };
								},
							);
						},
					}),
			}),
		}));
		vi.doMock("firebase-admin/messaging", () => ({
			getMessaging: () => ({ sendEachForMulticast }),
		}));
		try {
			const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
				string,
				RunnableCreatedTrigger | undefined
			>;
			const trigger = indexModule["onInvitationCreated"];
			expect(trigger).toBeDefined();

			const event = {
				params: { inviteId: MARKER_INVITE_ID_ALPHA },
				data: { data: () => pendingInvite() },
			};
			await trigger?.run(event);
			await trigger?.run(event);
			await trigger?.run(event);
			await trigger?.run(event);

			expect(sendEachForMulticast).toHaveBeenCalledTimes(3);

			vi.setSystemTime(new Date(start.getTime() + 24 * 60 * 60 * 1000));
			await trigger?.run(event);

			expect(sendEachForMulticast).toHaveBeenCalledTimes(4);
		} finally {
			vi.doUnmock("firebase-admin/firestore");
			vi.doUnmock("firebase-admin/messaging");
			vi.resetModules();
			vi.useRealTimers();
		}
	});

	it("uses non-colliding rateLimits keys for distinct (invitedBy, inviteeUid) pairs", async () => {
		const start = new Date("2026-06-15T12:00:00.000Z");
		vi.useFakeTimers({ now: start });
		const rateLimits = new Map<string, Record<string, unknown>>();
		const sendEachForMulticast = vi.fn(
			async (message: MulticastPayload): Promise<BatchSendResult> => ({
				responses: message.tokens.map(() => ({ success: true })),
				successCount: message.tokens.length,
				failureCount: 0,
			}),
		);
		vi.resetModules();
		const actualFirestore = await vi.importActual<
			typeof import("firebase-admin/firestore")
		>("firebase-admin/firestore");
		vi.doMock("firebase-admin/firestore", () => ({
			...actualFirestore,
			getFirestore: () => ({
				collection: (name: string) => ({
					doc: (id: string) => ({
						id,
						_collection: name,
						get: async () => {
							if (name === "notificationSettings") {
								const data = consentedSettings({ timeZone: "Europe/Madrid" });
								return { exists: true, data: () => data };
							}
							return { exists: false, data: () => undefined };
						},
					}),
					where: (field: string, _op: string, _value: string) => ({
						get: async () => {
							if (name === "pushTokens" && field === "userId") {
								return {
									docs: [
										{
											get: (key: string) =>
												key === "token" ? MARKER_DEVICE_ALPHA : undefined,
											ref: { delete: vi.fn(async () => {}) },
										},
									],
								};
							}
							return { docs: [] };
						},
					}),
				}),
				runTransaction: async <T>(
					work: (tx: {
						get: (ref: { id: string }) => Promise<{
							exists: boolean;
							data: () => Record<string, unknown> | undefined;
						}>;
						set: (ref: { id: string }, data: Record<string, unknown>) => void;
					}) => Promise<T>,
				): Promise<T> =>
					work({
						get: async (ref) => {
							const stored = rateLimits.get(ref.id);
							return { exists: stored !== undefined, data: () => stored };
						},
						set: (ref, data) => {
							rateLimits.set(ref.id, data);
						},
					}),
			}),
		}));
		vi.doMock("firebase-admin/messaging", () => ({
			getMessaging: () => ({ sendEachForMulticast }),
		}));
		try {
			const indexModule = (await import(INDEX_MODULE_PATH)) as Record<
				string,
				RunnableCreatedTrigger | undefined
			>;
			const trigger = indexModule["onInvitationCreated"];
			expect(trigger).toBeDefined();

			const pairOneEvent = {
				params: { inviteId: MARKER_INVITE_ID_ALPHA },
				data: {
					data: () =>
						pendingInvite({
							invitedBy: "MARKER_A_B",
							inviteeUid: "MARKER_C",
						}),
				},
			};
			const pairTwoEvent = {
				params: { inviteId: MARKER_INVITE_ID_BETA },
				data: {
					data: () =>
						pendingInvite({
							invitedBy: "MARKER_A",
							inviteeUid: "MARKER_B_C",
						}),
				},
			};

			await trigger?.run(pairOneEvent);
			await trigger?.run(pairOneEvent);
			await trigger?.run(pairOneEvent);
			await trigger?.run(pairOneEvent);
			await trigger?.run(pairTwoEvent);

			expect(sendEachForMulticast).toHaveBeenCalledTimes(4);
			expect(rateLimits.size).toBe(2);
		} finally {
			vi.doUnmock("firebase-admin/firestore");
			vi.doUnmock("firebase-admin/messaging");
			vi.resetModules();
			vi.useRealTimers();
		}
	});
});
