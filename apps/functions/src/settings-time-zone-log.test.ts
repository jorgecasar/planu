import { logger } from "firebase-functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * HU-1088: accepted notification settings (`consentVersion > 0`) must have a
 * `timeZone`. Whenever the server reads an accepted document without it, it
 * logs `logger.error(message, ...)`, with a message that names the time zone.
 */

const current = vi.hoisted(() => ({ firestore: undefined as unknown }));

vi.mock("firebase-admin/firestore", async (importOriginal) => ({
	...(await importOriginal<typeof import("firebase-admin/firestore")>()),
	getFirestore: () => current.firestore,
}));
// No case has a registered device, so nothing is ever pushed.
vi.mock("firebase-admin/messaging", () => ({ getMessaging: () => ({}) }));

const UID = "MARKER_UID_A";
const EVENT_ID = "MARKER_EVENT";
const SEND_ID = `${EVENT_ID}_${UID}`;
const SETTINGS_PATH = `notificationSettings/${UID}`;
const NOW = new Date("2026-07-01T00:00:00.000Z");
const TIME_ZONE_ERROR = expect.stringMatching(/time.?zone/i);

type Data = Record<string, unknown>;

const settings = (overrides: Data = {}): Data => ({
	invitations: true,
	expiring: true,
	starting: true,
	expiringLeadMin: 4320,
	startingLeadMin: 1440,
	consentVersion: 1,
	updatedAt: NOW,
	timeZone: "Europe/Madrid",
	...overrides,
});

const withoutTimeZone = (overrides: Data = {}): Data => {
	const { timeZone: _timeZone, ...rest } = settings(overrides);
	return rest;
};

const REMINDER = { eventId: EVENT_ID, userId: UID, notify: true };

/** In-memory slice of the admin Firestore API, keyed by document path. */
const fakeFirestore = (stored: Data | undefined) => {
	const docs = new Map<string, Data>([
		[
			`events/${EVENT_ID}`,
			{
				startDate: new Date("2026-07-10T16:00:00.000Z"),
				endDate: new Date("2026-07-12T18:00:00.000Z"),
				allDay: false,
				memberIds: [UID],
			},
		],
		[`eventReminders/${SEND_ID}`, REMINDER],
		// Due, so the sender claims it and reads the settings.
		[
			`scheduledSends/${SEND_ID}`,
			{
				eventId: EVENT_ID,
				userId: UID,
				kind: "starting",
				nextSendAt: new Date("2026-06-30T23:45:00.000Z"),
				sent: [],
			},
		],
	]);
	if (stored) docs.set(SETTINGS_PATH, stored);
	const ref = (path: string) => ({
		get: async () => ({ data: () => docs.get(path) }),
		set: async (data: Data) => {
			docs.set(path, data);
		},
		delete: async () => {
			docs.delete(path);
		},
	});
	const matches = (data: unknown, operator: string, value: unknown) => {
		if (operator === "==") return data === value;
		if (operator === "<=") return (data as Date) <= (value as Date);
		return Array.isArray(data) && data.includes(value);
	};
	type Filter = (data: Data) => boolean;
	const query = (name: string, filters: Filter[]) => ({
		where: (field: string, operator: string, value: unknown) =>
			query(name, [
				...filters,
				(data) => matches(data[field], operator, value),
			]),
		select: () => query(name, filters),
		get: async () => ({
			docs: [...docs]
				.filter(
					([path, data]) =>
						path.startsWith(`${name}/`) &&
						filters.every((filter) => filter(data)),
				)
				.map(([path, data]) => ({
					id: path.split("/").at(-1) as string,
					ref: ref(path),
					data: () => data,
					get: (field: string) => data[field],
				})),
		}),
	});
	return {
		collection: (name: string) => ({
			...query(name, []),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		runTransaction: async (run: (transaction: unknown) => unknown) =>
			run({
				get: async (target: { get(): Promise<unknown> }) => target.get(),
				set: (target: { set(data: Data): void }, data: Data) =>
					target.set(data),
				delete: (target: { delete(): void }) => target.delete(),
			}),
	};
};

const snapshot = (data: Data | undefined) => ({
	exists: data !== undefined,
	data: () => data,
});

/** Every server entry point that reads someone's notification settings. */
const READERS: [string, (stored: Data | undefined) => Promise<void>][] = [
	[
		"the settings are written",
		async (stored) => {
			const { onNotificationSettingsWritten } = await import("./index.js");
			await onNotificationSettingsWritten.run({
				params: { userId: UID },
				data: { before: snapshot(undefined), after: snapshot(stored) },
			} as never);
		},
	],
	[
		"a reminder is written",
		async () => {
			const { onEventReminderWritten } = await import("./index.js");
			await onEventReminderWritten.run({
				params: { reminderId: SEND_ID },
				data: { before: snapshot(undefined), after: snapshot(REMINDER) },
			} as never);
		},
	],
	[
		"an event is written",
		async () => {
			const { onEventWritten } = await import("./index.js");
			await onEventWritten.run({ params: { eventId: EVENT_ID } } as never);
		},
	],
	[
		"a due alert is sent",
		async () => {
			const { sendDueAlerts } = await import("./index.js");
			await sendDueAlerts.run({} as never);
		},
	],
	[
		"an invitation is created",
		async () => {
			const { onInvitationCreated } = await import("./index.js");
			await onInvitationCreated.run({
				params: { inviteId: "MARKER_INVITE" },
				data: snapshot({
					status: "pending",
					invitedBy: "MARKER_INVITER",
					inviteeUid: UID,
				}),
			} as never);
		},
	],
];

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe.each(READERS)("when %s", (_name, read) => {
	const deliver = async (stored: Data | undefined) => {
		current.firestore = fakeFirestore(stored);
		await read(stored);
	};

	it("logs an error for accepted settings without a time zone", async () => {
		const error = vi.spyOn(logger, "error").mockImplementation(() => {});

		await deliver(withoutTimeZone());

		expect(error.mock.calls[0]?.[0]).toEqual(TIME_ZONE_ERROR);
	});

	it.each([
		["accepted with a time zone", settings()],
		["not accepted", withoutTimeZone({ consentVersion: 0 })],
		["missing", undefined],
	])("logs only for the broken document, not one %s", async (_case, fine) => {
		const error = vi.spyOn(logger, "error").mockImplementation(() => {});

		await deliver(fine);
		const afterFine = error.mock.calls.length;
		await deliver(withoutTimeZone({ consentVersion: 2 }));

		expect(afterFine).toBe(0);
		expect(error.mock.calls[0]?.[0]).toEqual(TIME_ZONE_ERROR);
	});
});

describe("requireTimeZone", () => {
	const call = async (stored: Data | undefined) => {
		const { requireTimeZone } = await import("./schedule-sends.js");
		const error = vi.spyOn(logger, "error").mockImplementation(() => {});
		requireTimeZone(stored, UID);
		return error.mock.calls;
	};

	it.each([
		["no time zone", withoutTimeZone()],
		["an empty time zone", settings({ timeZone: "" })],
		["a time zone that is not a string", settings({ timeZone: 1 })],
	])("logs accepted settings with %s, naming the user", async (_case, data) => {
		expect(await call(data)).toEqual([[TIME_ZONE_ERROR, { userId: UID }]]);
	});

	it.each([
		["accepted with a time zone", settings()],
		["not accepted", withoutTimeZone({ consentVersion: 0 })],
		["without a consent version", withoutTimeZone({ consentVersion: null })],
		["missing", undefined],
	])("stays quiet for settings %s", async (_case, data) => {
		expect(await call(data)).toEqual([]);
	});
});
