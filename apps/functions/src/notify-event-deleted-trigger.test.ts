import { Timestamp } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onEventWritten } from "./index.js";

/**
 * HU-1337: `onEventWritten` notifies the other members when a shared plan is
 * deleted (`before` exists, `after` does not), and sends nothing on updates.
 */

const NOW = new Date("2026-06-15T12:00:00.000Z");
const MARKER_EVENT_ID = "MARKER_EVENT_WIRE_1337";
const MARKER_OWNER_UID = "MARKER_OWNER_WIRE_1337";
const MARKER_GUEST_UID = "MARKER_GUEST_WIRE_1337";
const MARKER_DEVICE_OWNER = "MARKER_DEVICE_OWNER_WIRE_1337";
const MARKER_DEVICE_GUEST = "MARKER_DEVICE_GUEST_WIRE_1337";

const mocks = vi.hoisted(() => ({
	recalculate: vi.fn(async () => {}),
	sendEachForMulticast: vi.fn(async (message: { tokens: string[] }) => ({
		responses: message.tokens.map(() => ({ success: true })),
		successCount: message.tokens.length,
		failureCount: 0,
	})),
	settingsByUid: new Map<string, Record<string, unknown>>(),
	devicesByUid: new Map<string, string[]>(),
}));

vi.mock("firebase-admin/firestore", async (original) => ({
	...(await original<typeof import("firebase-admin/firestore")>()),
	getFirestore: () => ({
		collection: (name: string) => ({
			doc: (id: string) => ({
				get: async () => {
					const data =
						name === "notificationSettings"
							? mocks.settingsByUid.get(id)
							: undefined;
					return { exists: data !== undefined, data: () => data };
				},
			}),
			where: (field: string, _op: string, value: string) => ({
				get: async () => {
					if (name === "pushTokens" && field === "userId") {
						const devices = mocks.devicesByUid.get(value) ?? [];
						return {
							docs: devices.map((device) => ({
								get: (key: string) => (key === "token" ? device : undefined),
								ref: { delete: vi.fn(async () => {}) },
							})),
						};
					}
					return { docs: [] };
				},
			}),
		}),
	}),
}));

vi.mock("firebase-admin/messaging", async (original) => ({
	...(await original<typeof import("firebase-admin/messaging")>()),
	getMessaging: () => ({
		sendEachForMulticast: mocks.sendEachForMulticast,
	}),
}));

vi.mock("./firestore-schedule-store.js", () => ({
	createFirestoreScheduleDeps: () => ({}),
	listDueSends: vi.fn(),
	transactionScope: () => (work: (deps: object) => unknown) => work({}),
}));

vi.mock("./schedule-sends.js", () => ({
	handleEventWritten: mocks.recalculate,
	handleReminderWritten: vi.fn(),
	handleSettingsWritten: vi.fn(),
	requireTimeZone: vi.fn(),
	toDate: (value: unknown) => {
		if (value instanceof Date) return value;
		const stamp = value as { toDate?: () => Date } | null | undefined;
		return typeof stamp?.toDate === "function" ? stamp.toDate() : undefined;
	},
}));

const sharedDoc = {
	title: "MARKER_WIRE_TITLE_1337",
	location: "MARKER_WIRE_PLACE_1337",
	userId: MARKER_OWNER_UID,
	memberIds: [MARKER_OWNER_UID, MARKER_GUEST_UID],
	roles: { [MARKER_GUEST_UID]: "viewer" },
	startDate: Timestamp.fromDate(new Date("2026-06-20T18:00:00.000Z")),
	endDate: Timestamp.fromDate(new Date("2026-06-20T21:00:00.000Z")),
	allDay: false,
};

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	vi.clearAllMocks();
	mocks.settingsByUid.clear();
	mocks.devicesByUid.clear();
	const consented = {
		invitations: true,
		expiring: true,
		starting: true,
		consentVersion: 2,
		timeZone: "Europe/Madrid",
	};
	mocks.settingsByUid.set(MARKER_OWNER_UID, consented);
	mocks.settingsByUid.set(MARKER_GUEST_UID, consented);
	mocks.devicesByUid.set(MARKER_OWNER_UID, [MARKER_DEVICE_OWNER]);
	mocks.devicesByUid.set(MARKER_GUEST_UID, [MARKER_DEVICE_GUEST]);
});

afterEach(() => {
	vi.useRealTimers();
});

describe("onEventWritten deletion wiring (HU-1337)", () => {
	it("notifies the other members when an event is deleted and does not notify on updates", async () => {
		await onEventWritten.run({
			time: NOW.toISOString(),
			params: { eventId: MARKER_EVENT_ID },
			data: {
				before: { exists: true, data: () => sharedDoc },
				after: { exists: true, data: () => sharedDoc },
			},
		} as never);

		expect(mocks.sendEachForMulticast).not.toHaveBeenCalled();

		await onEventWritten.run({
			time: NOW.toISOString(),
			params: { eventId: MARKER_EVENT_ID },
			data: {
				before: { exists: true, data: () => sharedDoc },
				after: { exists: false, data: () => undefined },
			},
		} as never);

		expect(mocks.sendEachForMulticast).toHaveBeenCalledTimes(1);
		const sent = mocks.sendEachForMulticast.mock.calls[0]?.[0] as
			| {
					tokens?: string[];
					notification?: { body?: string };
					data?: Record<string, string>;
			  }
			| undefined;
		expect(sent?.tokens).toEqual([MARKER_DEVICE_GUEST]);
		expect(sent?.notification?.body).toBe("Un plan compartido se ha cancelado");
		expect(sent?.data).toEqual({ kind: "deleted" });
	});
});
