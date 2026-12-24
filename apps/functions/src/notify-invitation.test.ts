import { describe, expect, it, vi } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

/**
 * Contract for HU-895: sending a generic push notification when an invitation
 * is created in `eventInvites/{inviteId}`.
 *
 * Public interface fixed by these tests:
 * - `./notify-invitation.js` exports `handleInvitationCreated(invite, deps)`
 *   where `invite` is the created document data (`Record<string, unknown> | undefined`)
 *   and `deps` injects `getSettings(uid)`, `listPushTokens(uid)` and
 *   `messaging.sendEachForMulticast(message)`.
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
	webpush?: unknown;
}

interface BatchSendResult {
	responses: Array<{ success: boolean; error?: { code?: string } }>;
	successCount: number;
	failureCount: number;
}

interface NotifyInvitationDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	messaging: {
		sendEachForMulticast(message: MulticastPayload): Promise<BatchSendResult>;
	};
}

interface NotifyInvitationModule {
	handleInvitationCreated(
		invite: Record<string, unknown> | undefined,
		deps: NotifyInvitationDeps,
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
	} = {},
) {
	const settings = "settings" in over ? over.settings : consentedSettings();
	const devices = over.devices ?? [MARKER_DEVICE_ALPHA];
	const getSettings = vi.fn(async (_uid: string) => settings);
	const listPushTokens = vi.fn(async (_uid: string) => devices);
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
