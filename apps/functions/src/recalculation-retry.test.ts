/**
 * HU-1089: the triggers that recalculate alerts give up, logging, on events
 * older than `MAX_EVENT_AGE_MS` (`./event-age.js`), so their retries end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	onEventReminderWritten,
	onEventWritten,
	onNotificationSettingsWritten,
} from "./index.js";

const mocks = vi.hoisted(() => ({
	recalculate: vi.fn(),
	log: {
		debug: vi.fn(),
		log: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		write: vi.fn(),
	},
}));

vi.mock("firebase-functions", async (original) => ({
	...(await original<typeof import("firebase-functions")>()),
	logger: mocks.log,
}));
vi.mock("firebase-functions/logger", () => mocks.log);
vi.mock("firebase-admin/firestore", async (original) => ({
	...(await original<typeof import("firebase-admin/firestore")>()),
	getFirestore: () => ({}),
}));
vi.mock("./firestore-schedule-store.js", () => ({
	createFirestoreScheduleDeps: () => ({}),
	listDueSends: vi.fn(),
	transactionScope: () => (work: (deps: object) => unknown) => work({}),
}));
vi.mock("./schedule-sends.js", () => ({
	handleEventWritten: mocks.recalculate,
	handleReminderWritten: mocks.recalculate,
	handleSettingsWritten: mocks.recalculate,
}));

const NOW = new Date("2026-06-15T12:00:00.000Z");
const reminder = { eventId: "MARKER_EVENT", userId: "MARKER_UID" };
const snapshot = { data: () => reminder };

const triggers = [
	["onEventReminderWritten", onEventReminderWritten],
	["onEventWritten", onEventWritten],
	["onNotificationSettingsWritten", onNotificationSettingsWritten],
] as const;

/** Delivers a write that happened `ageMs` ago. */
const deliver = async (
	trigger: (typeof triggers)[number][1],
	ageMs: number,
) => {
	await trigger.run({
		time: new Date(NOW.getTime() - ageMs).toISOString(),
		params: {
			reminderId: "MARKER_EVENT_MARKER_UID",
			eventId: "MARKER_EVENT",
			userId: "MARKER_UID",
		},
		data: { before: snapshot, after: snapshot },
	} as never);
};

const logCalls = () =>
	Object.values(mocks.log).flatMap((method) => method.mock.calls);

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	vi.clearAllMocks();
});

afterEach(() => {
	vi.useRealTimers();
});

describe.each(triggers)("%s", (_name, trigger) => {
	it("gives up on an event older than the limit, and logs it", async () => {
		await expect(import("./event-age.js")).resolves.toHaveProperty(
			"MAX_EVENT_AGE_MS",
		);
		const { MAX_EVENT_AGE_MS } = await import("./event-age.js");
		mocks.recalculate.mockRejectedValue(new Error("MARKER_FAILURE"));

		await expect(
			deliver(trigger, MAX_EVENT_AGE_MS + 1000),
		).resolves.toBeUndefined();

		expect(mocks.recalculate).not.toHaveBeenCalled();
		expect(logCalls().length).toBeGreaterThan(0);
	});

	it("still recalculates a recent event and lets its failure through", async () => {
		await expect(import("./event-age.js")).resolves.toHaveProperty(
			"MAX_EVENT_AGE_MS",
		);
		const { MAX_EVENT_AGE_MS } = await import("./event-age.js");
		mocks.recalculate.mockRejectedValue(new Error("MARKER_FAILURE"));

		await expect(deliver(trigger, MAX_EVENT_AGE_MS - 1000)).rejects.toThrow(
			"MARKER_FAILURE",
		);
		expect(mocks.recalculate).toHaveBeenCalledTimes(1);
	});
});
