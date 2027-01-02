import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";

/**
 * Contract for HU-1316: notifying the other members when a shared plan changes
 * in a way that matters (start, end, chosen day or place).
 *
 * Public interface fixed by these tests:
 * - `./notify-event-changed.js` exports
 *   `handleEventChanged(before, after, deps)` where `before`/`after` are the
 *   Firestore document data (`Record<string, unknown> | undefined`) and `deps`
 *   injects `getSettings(uid)`, `listPushTokens(uid)`,
 *   `messaging.sendEachForMulticast`, `deletePushToken`, optional `logError`,
 *   `now()`, `wasNotifiedWithinHour(eventId, userId)` and
 *   `markNotified(eventId, userId)`.
 * - It notifies members of `memberIds` except the writer (`after.updatedBy`).
 * - It only notifies when start, end, chosen day (`plannedAt`) or place
 *   (`location`) changed. Title/description/tags/cover changes do not notify.
 * - It sends nothing for a plan that is already past relative to `deps.now()`.
 * - It sends nothing to a member without consent or without a registered device.
 * - It sends at most one alert per person, plan and hour (skips when
 *   `wasNotifiedWithinHour` returns true; records with `markNotified`).
 * - The notification is generic: body «Un plan compartido ha cambiado», no
 *   title, place, dates or names, and `data` carries `kind: "changed"` and the
 *   `eventId` so the service worker opens the plan.
 */

interface MulticastPayload {
	tokens: string[];
	notification?: { title?: string; body?: string };
	data?: Record<string, string>;
}

interface BatchSendResult {
	responses: Array<{ success: boolean; error?: { code?: string } }>;
	successCount: number;
	failureCount: number;
}

interface NotifyEventChangedDeps {
	getSettings(uid: string): Promise<Record<string, unknown> | undefined>;
	listPushTokens(uid: string): Promise<readonly string[]>;
	messaging: {
		sendEachForMulticast(message: MulticastPayload): Promise<BatchSendResult>;
	};
	deletePushToken: (device: string) => Promise<void>;
	logError?: (message: string, error: Error) => void;
	now(): Date;
	wasNotifiedWithinHour(eventId: string, userId: string): Promise<boolean>;
	markNotified(eventId: string, userId: string): Promise<void>;
}

interface NotifyEventChangedModule {
	handleEventChanged(
		eventId: string,
		before: Record<string, unknown> | undefined,
		after: Record<string, unknown> | undefined,
		deps: NotifyEventChangedDeps,
	): Promise<unknown>;
}

const MODULE_PATH: string = "./notify-event-changed.js";
const EXPECTED_BODY = "Un plan compartido ha cambiado";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_1316";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const FUTURE_START = Timestamp.fromDate(new Date("2026-06-20T18:00:00.000Z"));
const FUTURE_END = Timestamp.fromDate(new Date("2026-06-20T21:00:00.000Z"));
const FUTURE_START_MOVED = Timestamp.fromDate(
	new Date("2026-06-20T19:00:00.000Z"),
);
const FUTURE_END_MOVED = Timestamp.fromDate(
	new Date("2026-06-20T22:00:00.000Z"),
);
const PAST_START = Timestamp.fromDate(new Date("2026-06-10T10:00:00.000Z"));
const PAST_END = Timestamp.fromDate(new Date("2026-06-10T12:00:00.000Z"));
const CHOSEN_DAY = Timestamp.fromDate(new Date("2026-06-21T00:00:00.000Z"));
const CHOSEN_DAY_MOVED = Timestamp.fromDate(
	new Date("2026-06-22T00:00:00.000Z"),
);

const MARKER_OWNER_UID = "MARKER_OWNER_UID_1316";
const MARKER_EDITOR_UID = "MARKER_EDITOR_UID_1316";
const MARKER_GUEST_UID = "MARKER_GUEST_UID_1316";
const MARKER_DEVICE_OWNER = "MARKER_DEVICE_OWNER_1316";
const MARKER_DEVICE_EDITOR = "MARKER_DEVICE_EDITOR_1316";
const MARKER_DEVICE_GUEST = "MARKER_DEVICE_GUEST_1316";
const MARKER_TITLE = "MARKER_PRIVATE_TITLE_1316";
const MARKER_LOCATION = "MARKER_PRIVATE_PLACE_1316";
const MARKER_LOCATION_MOVED = "MARKER_PRIVATE_PLACE_MOVED_1316";
const MARKER_DESCRIPTION = "MARKER_PRIVATE_DESC_1316";
const MARKER_OWNER_NAME = "MARKER_OWNER_NAME_1316";

function sharedEvent(
	over: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		title: MARKER_TITLE,
		description: MARKER_DESCRIPTION,
		location: MARKER_LOCATION,
		ownerName: MARKER_OWNER_NAME,
		userId: MARKER_OWNER_UID,
		memberIds: [MARKER_OWNER_UID, MARKER_EDITOR_UID, MARKER_GUEST_UID],
		roles: {
			[MARKER_EDITOR_UID]: "editor",
			[MARKER_GUEST_UID]: "viewer",
		},
		startDate: FUTURE_START,
		endDate: FUTURE_END,
		allDay: false,
		updatedBy: MARKER_EDITOR_UID,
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
		recent?: Set<string>;
	} = {},
) {
	const settingsByUid = over.settingsByUid ?? {
		[MARKER_OWNER_UID]: consentedSettings(),
		[MARKER_EDITOR_UID]: consentedSettings(),
		[MARKER_GUEST_UID]: consentedSettings(),
	};
	const devicesByUid = over.devicesByUid ?? {
		[MARKER_OWNER_UID]: [MARKER_DEVICE_OWNER],
		[MARKER_EDITOR_UID]: [MARKER_DEVICE_EDITOR],
		[MARKER_GUEST_UID]: [MARKER_DEVICE_GUEST],
	};
	const recent = over.recent ?? new Set<string>();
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
	const wasNotifiedWithinHour = vi.fn(async (eventId: string, userId: string) =>
		recent.has(`${eventId}::${userId}`),
	);
	const markNotified = vi.fn(async (eventId: string, userId: string) => {
		recent.add(`${eventId}::${userId}`);
	});
	return {
		getSettings,
		listPushTokens,
		messaging: { sendEachForMulticast },
		deletePushToken,
		logError,
		now,
		wasNotifiedWithinHour,
		markNotified,
	};
}

function sentDevices(
	spy: ReturnType<typeof createDeps>["messaging"]["sendEachForMulticast"],
): string[] {
	return spy.mock.calls.flatMap(([message]) => message.tokens);
}

describe("handleEventChanged (HU-1316)", () => {
	it("notifies the other members when start, end, chosen day or place of a shared plan changes", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;

		const startDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ startDate: FUTURE_START_MOVED }),
			startDeps,
		);
		expect(sentDevices(startDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_OWNER,
		);

		const endDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ endDate: FUTURE_END_MOVED }),
			endDeps,
		);
		expect(sentDevices(endDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_OWNER,
		);

		const dayDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent({ plannedAt: CHOSEN_DAY }),
			sharedEvent({ plannedAt: CHOSEN_DAY_MOVED }),
			dayDeps,
		);
		expect(sentDevices(dayDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_OWNER,
		);

		const placeDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			placeDeps,
		);
		expect(sentDevices(placeDeps.messaging.sendEachForMulticast)).toContain(
			MARKER_DEVICE_OWNER,
		);
	});

	it("does not notify when only title, description, tags or cover change, or when the plan is already past", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;

		const cosmeticDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({
				title: "MARKER_NEW_TITLE_1316",
				description: "MARKER_NEW_DESC_1316",
				tags: ["MARKER_TAG_1316"],
				imageUrl: "https://example.test/cover.png",
				coverFocus: { x: 0.2, y: 0.8 },
			}),
			cosmeticDeps,
		);
		expect(cosmeticDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();

		const pastDeps = createDeps();
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent({ startDate: PAST_START, endDate: PAST_END }),
			sharedEvent({
				startDate: PAST_START,
				endDate: PAST_END,
				location: MARKER_LOCATION_MOVED,
			}),
			pastDeps,
		);
		expect(pastDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("sends nothing to members without notification consent or without a registered device", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;

		const noConsentDeps = createDeps({
			settingsByUid: {
				[MARKER_OWNER_UID]: consentedSettings({ consentVersion: 0 }),
				[MARKER_GUEST_UID]: undefined,
			},
			devicesByUid: {
				[MARKER_OWNER_UID]: [MARKER_DEVICE_OWNER],
				[MARKER_GUEST_UID]: [MARKER_DEVICE_GUEST],
			},
		});
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			noConsentDeps,
		);
		expect(noConsentDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();

		const noDeviceDeps = createDeps({
			devicesByUid: {
				[MARKER_OWNER_UID]: [],
				[MARKER_GUEST_UID]: ["", "   "],
			},
		});
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			noDeviceDeps,
		);
		expect(noDeviceDeps.messaging.sendEachForMulticast).not.toHaveBeenCalled();
	});

	it("never notifies the person who made the change", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;
		const deps = createDeps();

		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({
				location: MARKER_LOCATION_MOVED,
				updatedBy: MARKER_EDITOR_UID,
			}),
			deps,
		);

		expect(deps.getSettings).not.toHaveBeenCalledWith(MARKER_EDITOR_UID);
		expect(deps.listPushTokens).not.toHaveBeenCalledWith(MARKER_EDITOR_UID);
		expect(sentDevices(deps.messaging.sendEachForMulticast)).not.toContain(
			MARKER_DEVICE_EDITOR,
		);
		expect(
			sentDevices(deps.messaging.sendEachForMulticast).length,
		).toBeGreaterThan(0);
	});

	it("sends at most one alert per person, plan and hour", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;
		const deps = createDeps();

		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			deps,
		);
		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			sharedEvent({ location: MARKER_LOCATION, startDate: FUTURE_START_MOVED }),
			deps,
		);

		const ownerDeliveries = sentDevices(
			deps.messaging.sendEachForMulticast,
		).filter((device) => device === MARKER_DEVICE_OWNER);
		expect(ownerDeliveries).toHaveLength(1);
		expect(deps.markNotified).toHaveBeenCalled();
	});

	it("sends a generic notice with kind changed and the eventId, without leaking plan details", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleEventChanged",
		);
		const { handleEventChanged } = (await import(
			MODULE_PATH
		)) as NotifyEventChangedModule;
		const deps = createDeps();

		await handleEventChanged(
			MARKER_EVENT_ID,
			sharedEvent(),
			sharedEvent({ location: MARKER_LOCATION_MOVED }),
			deps,
		);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalled();
		for (const [message] of deps.messaging.sendEachForMulticast.mock.calls) {
			expect(message.notification?.body).toBe(EXPECTED_BODY);
			expect(message.notification?.title?.trim().length).toBeGreaterThan(0);
			expect(message.data?.["kind"]).toBe("changed");
			expect(message.data?.["eventId"]).toBe(MARKER_EVENT_ID);
			const serialised = JSON.stringify(message);
			expect(serialised).not.toContain(MARKER_TITLE);
			expect(serialised).not.toContain(MARKER_LOCATION);
			expect(serialised).not.toContain(MARKER_LOCATION_MOVED);
			expect(serialised).not.toContain(MARKER_DESCRIPTION);
			expect(serialised).not.toContain(MARKER_OWNER_NAME);
			expect(serialised).not.toContain("2026-06-20");
		}
	});
});
