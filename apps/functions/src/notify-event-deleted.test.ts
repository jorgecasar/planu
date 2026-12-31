import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";

/**
 * Contract for HU-1337: notifying the other members of a shared plan when its
 * owner deletes it.
 *
 * Public interface fixed by these tests:
 * - `./notify-event-deleted.js` exports `handleEventDeleted(event, deps)` where
 *   `event` is the deleted Firestore document data
 *   (`Record<string, unknown> | undefined`) and `deps` injects
 *   `getSettings(uid)`, `listPushTokens(uid)`, `messaging.sendEachForMulticast`,
 *   `deletePushToken`, optional `logError` and `now()`.
 * - Recipients are the members of `memberIds` except `userId` (the owner).
 * - Each recipient is notified only if they have recorded notification consent
 *   (`consentVersion > 0`), at least one notice type enabled (`invitations`,
 *   `expiring`, or `starting`), and at least one non-blank registered device.
 * - The notification text is generic: body «Un plan compartido se ha cancelado»,
 *   no title, place, dates or names, and `data: { kind: "deleted" }` so the
 *   service worker recognises it and opens the plan list.
 * - Plans that are already past relative to `deps.now()` send nothing.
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
}

interface BatchSendResult {
	responses: Array<{ success: boolean; error?: { code?: string } }>;
	successCount: number;
	failureCount: number;
}

interface NotifyEventDeletedDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	messaging: {
		sendEachForMulticast(message: MulticastPayload): Promise<BatchSendResult>;
	};
	deletePushToken: (device: string) => Promise<void>;
	logError?: (message: string, error: Error) => void;
	now(): Date;
}

interface NotifyEventDeletedModule {
	handleEventDeleted(
		event: Record<string, unknown> | undefined,
		deps: NotifyEventDeletedDeps,
	): Promise<unknown>;
}

const MODULE_PATH: string = "./notify-event-deleted.js";
const EXPECTED_BODY = "Un plan compartido se ha cancelado";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const FUTURE_START = Timestamp.fromDate(new Date("2026-06-20T18:00:00.000Z"));
const FUTURE_END = Timestamp.fromDate(new Date("2026-06-20T21:00:00.000Z"));
const PAST_START = Timestamp.fromDate(new Date("2026-06-10T10:00:00.000Z"));
const PAST_END = Timestamp.fromDate(new Date("2026-06-10T12:00:00.000Z"));
const PAST_DAY_START = Timestamp.fromDate(new Date("2026-06-08T00:00:00.000Z"));
const PAST_DAY_END = Timestamp.fromDate(new Date("2026-06-10T00:00:00.000Z"));

const MARKER_OWNER_UID = "MARKER_OWNER_UID_1337";
const MARKER_GUEST_A_UID = "MARKER_GUEST_A_UID_1337";
const MARKER_GUEST_B_UID = "MARKER_GUEST_B_UID_1337";
const MARKER_DEVICE_OWNER = "MARKER_DEVICE_OWNER_1337";
const MARKER_DEVICE_A1 = "MARKER_DEVICE_A1_1337";
const MARKER_DEVICE_A2 = "MARKER_DEVICE_A2_1337";
const MARKER_DEVICE_B1 = "MARKER_DEVICE_B1_1337";
const MARKER_EVENT_TITLE = "MARKER_PRIVATE_DINNER_1337";
const MARKER_EVENT_LOCATION = "MARKER_CALLE_MAYOR_42";
const MARKER_EVENT_DESCRIPTION = "MARKER_PRIVATE_NOTES_1337";
const MARKER_OWNER_NAME = "MARKER_OWNER_NAME_1337";

function sharedEvent(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		title: MARKER_EVENT_TITLE,
		location: MARKER_EVENT_LOCATION,
		description: MARKER_EVENT_DESCRIPTION,
		ownerName: MARKER_OWNER_NAME,
		userId: MARKER_OWNER_UID,
		memberIds: [MARKER_OWNER_UID, MARKER_GUEST_A_UID, MARKER_GUEST_B_UID],
		roles: {
			[MARKER_GUEST_A_UID]: "viewer",
			[MARKER_GUEST_B_UID]: "editor",
		},
		startDate: FUTURE_START,
		endDate: FUTURE_END,
		allDay: false,
		...over,
	};
}

function consentedSettings(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		invitations: true,
		expiring: true,
		starting: true,
		expiringLeadMin: 2880,
		startingLeadMin: 1440,
		consentVersion: 2,
		timeZone: "Europe/Madrid",
		...over,
	};
}

function createDeps(
	over: {
		settingsByUid?: Record<string, Record<string, unknown> | undefined>;
		devicesByUid?: Record<string, readonly string[]>;
		now?: Date;
	} = {},
) {
	const settingsByUid = over.settingsByUid ?? {
		[MARKER_OWNER_UID]: consentedSettings(),
		[MARKER_GUEST_A_UID]: consentedSettings(),
		[MARKER_GUEST_B_UID]: consentedSettings(),
	};
	const devicesByUid = over.devicesByUid ?? {
		[MARKER_OWNER_UID]: [MARKER_DEVICE_OWNER],
		[MARKER_GUEST_A_UID]: [MARKER_DEVICE_A1, MARKER_DEVICE_A2],
		[MARKER_GUEST_B_UID]: [MARKER_DEVICE_B1],
	};
	const getSettings = vi.fn(async (uid: string) => settingsByUid[uid]);
	const listPushTokens = vi.fn(async (uid: string) => devicesByUid[uid] ?? []);
	const sendEachForMulticast = vi.fn(
		async (message: MulticastPayload): Promise<BatchSendResult> => ({
			responses: message.tokens.map(() => ({ success: true })),
			successCount: message.tokens.length,
			failureCount: 0,
		}),
	);
	const deletePushToken = vi.fn(async (_device: string) => {});
	const logError = vi.fn((_message: string, _error: Error) => {});
	const now = () => over.now ?? NOW;

	return {
		getSettings,
		listPushTokens,
		messaging: { sendEachForMulticast },
		deletePushToken,
		logError,
		now,
	};
}

function sentDevices(
	spy: ReturnType<typeof createDeps>["messaging"]["sendEachForMulticast"],
): string[] {
	return spy.mock.calls.flatMap(([message]) => message.tokens);
}

describe("handleEventDeleted (HU-1337)", () => {
	it("notifies every other member's registered devices when a shared plan is deleted", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const deps = createDeps();

		await handleEventDeleted(sharedEvent(), deps);

		const delivered = sentDevices(deps.messaging.sendEachForMulticast);
		expect(delivered.toSorted()).toEqual(
			[MARKER_DEVICE_A1, MARKER_DEVICE_A2, MARKER_DEVICE_B1].toSorted(),
		);
		for (const [message] of deps.messaging.sendEachForMulticast.mock.calls) {
			expect(message.notification?.body).toBe(EXPECTED_BODY);
			expect(message.notification?.title?.trim().length).toBeGreaterThan(0);
			expect(message.data).toEqual({ kind: "deleted" });
		}
	});

	it("also notifies other members when deleting an ongoing or undated shared plan", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const ongoingDeps = createDeps();
		const undatedDeps = createDeps();

		await handleEventDeleted(
			sharedEvent({
				startDate: PAST_START,
				endDate: FUTURE_END,
				allDay: false,
			}),
			ongoingDeps,
		);
		await handleEventDeleted(
			sharedEvent({
				startDate: null,
				endDate: null,
			}),
			undatedDeps,
		);

		expect(sentDevices(ongoingDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_A1,
		);
		expect(sentDevices(undatedDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_A1,
		);
	});

	it("never notifies the owner who deleted the plan, and sends nothing for a private plan", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const sharedDeps = createDeps();
		const privateDeps = createDeps();

		await handleEventDeleted(sharedEvent(), sharedDeps);
		await handleEventDeleted(
			sharedEvent({ memberIds: [MARKER_OWNER_UID], roles: {} }),
			privateDeps,
		);

		expect(sharedDeps.getSettings).not.toHaveBeenCalledWith(MARKER_OWNER_UID);
		expect(sharedDeps.listPushTokens).not.toHaveBeenCalledWith(
			MARKER_OWNER_UID,
		);
		expect(
			sentDevices(sharedDeps.messaging.sendEachForMulticast),
		).not.toContain(MARKER_DEVICE_OWNER);
		expect(privateDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("sends nothing to members without notification consent or without a registered device", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;

		const noConsentDeps = createDeps({
			settingsByUid: {
				[MARKER_GUEST_A_UID]: undefined,
				[MARKER_GUEST_B_UID]: consentedSettings({ consentVersion: 0 }),
			},
		});
		const missingConsentDeps = createDeps({
			settingsByUid: {
				[MARKER_GUEST_A_UID]: { invitations: true, starting: true },
				[MARKER_GUEST_B_UID]: consentedSettings({ consentVersion: 0 }),
			},
		});
		const noDeviceDeps = createDeps({
			devicesByUid: {
				[MARKER_GUEST_A_UID]: [],
				[MARKER_GUEST_B_UID]: ["", "   "],
			},
		});
		const mixedDeps = createDeps({
			settingsByUid: {
				[MARKER_GUEST_A_UID]: consentedSettings({ consentVersion: 0 }),
				[MARKER_GUEST_B_UID]: consentedSettings(),
			},
			devicesByUid: {
				[MARKER_GUEST_A_UID]: [MARKER_DEVICE_A1],
				[MARKER_GUEST_B_UID]: [MARKER_DEVICE_B1],
			},
		});

		await handleEventDeleted(sharedEvent(), noConsentDeps);
		await handleEventDeleted(sharedEvent(), missingConsentDeps);
		await handleEventDeleted(sharedEvent(), noDeviceDeps);
		await handleEventDeleted(sharedEvent(), mixedDeps);

		expect(noConsentDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(
			missingConsentDeps.messaging.sendEachForMulticast,
		).not.toHaveBeenCalled();
		expect(noDeviceDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(sentDevices(mixedDeps.messaging.sendEachForMulticast)).toEqual([
			MARKER_DEVICE_B1,
		]);
	});

	it("sends nothing to a consented member when every notice type is off", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;

		const allOffSettings = consentedSettings({
			invitations: false,
			expiring: false,
			starting: false,
		});
		const allOffDeps = createDeps({
			settingsByUid: {
				[MARKER_GUEST_A_UID]: allOffSettings,
				[MARKER_GUEST_B_UID]: allOffSettings,
			},
		});
		const oneOnDeps = createDeps({
			settingsByUid: {
				[MARKER_GUEST_A_UID]: allOffSettings,
				[MARKER_GUEST_B_UID]: consentedSettings({
					invitations: false,
					expiring: true,
					starting: false,
				}),
			},
			devicesByUid: {
				[MARKER_GUEST_A_UID]: [MARKER_DEVICE_A1],
				[MARKER_GUEST_B_UID]: [MARKER_DEVICE_B1],
			},
		});

		await handleEventDeleted(sharedEvent(), allOffDeps);
		await handleEventDeleted(sharedEvent(), oneOnDeps);

		expect(allOffDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(sentDevices(oneOnDeps.messaging.sendEachForMulticast)).toEqual([
			MARKER_DEVICE_B1,
		]);
	});

	it("sends generic text «Un plan compartido se ha cancelado» with no title, place, dates or names", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const deps = createDeps({
			devicesByUid: {
				[MARKER_GUEST_A_UID]: [MARKER_DEVICE_A1],
				[MARKER_GUEST_B_UID]: [],
			},
		});

		await handleEventDeleted(sharedEvent(), deps);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = deps.messaging.sendEachForMulticast.mock.calls[0]?.[0];
		expect(sent?.notification?.body).toBe(EXPECTED_BODY);
		expect(sent?.notification?.title?.trim().length).toBeGreaterThan(0);
		expect(sent?.data).toEqual({ kind: "deleted" });
		const serialised = JSON.stringify({
			notification: sent?.notification,
			data: sent?.data,
			webpush: sent?.webpush,
		});
		expect(serialised).not.toContain(MARKER_EVENT_TITLE);
		expect(serialised).not.toContain(MARKER_EVENT_LOCATION);
		expect(serialised).not.toContain(MARKER_EVENT_DESCRIPTION);
		expect(serialised).not.toContain(MARKER_OWNER_NAME);
		expect(serialised).not.toContain(MARKER_OWNER_UID);
		expect(serialised).not.toContain(MARKER_GUEST_A_UID);
		expect(serialised).not.toContain("2026");
	});

	it("sends nothing when deleting a plan that is already past", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const pastTimedDeps = createDeps();
		const pastAllDayDeps = createDeps();
		const pastStartOnlyDeps = createDeps();

		await handleEventDeleted(
			sharedEvent({
				startDate: PAST_START,
				endDate: PAST_END,
				allDay: false,
			}),
			pastTimedDeps,
		);
		await handleEventDeleted(
			sharedEvent({
				startDate: PAST_DAY_START,
				endDate: PAST_DAY_END,
				allDay: true,
			}),
			pastAllDayDeps,
		);
		await handleEventDeleted(
			sharedEvent({
				startDate: PAST_START,
				endDate: null,
				allDay: false,
			}),
			pastStartOnlyDeps,
		);

		expect(pastTimedDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
		expect(
			pastAllDayDeps.messaging.sendEachForMulticast,
		).not.toHaveBeenCalled();
		expect(
			pastStartOnlyDeps.messaging.sendEachForMulticast,
		).not.toHaveBeenCalled();
	});

	it("cleans up dead push devices when sending deletion notifications", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventDeleted",
		);
		const { handleEventDeleted } = (await import(
			MODULE_PATH
		)) as NotifyEventDeletedModule;
		const deps = createDeps({
			devicesByUid: {
				[MARKER_GUEST_A_UID]: [MARKER_DEVICE_A1, MARKER_DEVICE_A2],
				[MARKER_GUEST_B_UID]: [],
			},
		});
		deps.messaging.sendEachForMulticast.mockResolvedValueOnce({
			responses: [
				{ success: true },
				{
					success: false,
					error: { code: "messaging/registration-token-not-registered" },
				},
			],
			successCount: 1,
			failureCount: 1,
		});

		await handleEventDeleted(sharedEvent(), deps);

		expect(deps.deletePushToken).toHaveBeenCalledTimes(1);
		expect(deps.deletePushToken).toHaveBeenCalledWith(MARKER_DEVICE_A2);
	});
});
