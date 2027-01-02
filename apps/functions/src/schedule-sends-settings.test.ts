import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createFirestoreScheduleDeps,
	transactionScope,
} from "./firestore-schedule-store.js";
import { FUNCTIONS_REGION } from "./region.js";
import type { PersonScope } from "./schedule-sends.js";

/**
 * HU-1062: saving a person's notification settings recalculates the next send
 * of all their event alerts, without repeating what was already sent.
 *
 * Contract:
 *
 * - `handleSettingsWritten(userId, deps, inScope)` in `./schedule-sends.js`
 *   applies `handleReminderWritten` to every event the person is a member of
 *   and every reminder of theirs, once per event, each in its own
 *   `PersonScope` (HU-1071).
 * - `onNotificationSettingsWritten` in `./index.js` runs it when
 *   `notificationSettings/{userId}` is written. No `retry`.
 *
 * Asserted on what is left in the database, so how events are listed is free.
 */

const current = vi.hoisted(() => ({ firestore: undefined as unknown }));

vi.mock("firebase-admin/firestore", async (importOriginal) => ({
	...(await importOriginal<typeof import("firebase-admin/firestore")>()),
	getFirestore: () => current.firestore,
}));

// Typed as `string`, and loaded with `import()` inside an assertion.
const MODULE_PATH: string = "./schedule-sends.js";
// biome-ignore lint/suspicious/noExplicitAny: the export does not exist yet.
const load = async (): Promise<any> => await import(MODULE_PATH);
const INDEX_PATH: string = "./index.js";
// biome-ignore lint/suspicious/noExplicitAny: the export does not exist yet.
const loadIndex = async (): Promise<any> => await import(INDEX_PATH);

const UID = "MARKER_UID_A";
const OTHER_UID = "MARKER_UID_B";
const FIRST = "MARKER_EVENT_1";
const SECOND = "MARKER_EVENT_2";

const NOW = new Date("2026-07-01T00:00:00.000Z");

/** Milestones of the events below with the default settings, oldest first. */
const STARTING = {
	kind: "starting",
	at: new Date("2026-07-09T16:00:00.000Z"),
};
const EXPIRING = {
	kind: "expiring",
	at: new Date("2026-07-09T18:00:00.000Z"),
};
/** `STARTING` with a lead of one hour instead of one day. */
const HOUR_BEFORE = {
	kind: "starting",
	at: new Date("2026-07-10T15:00:00.000Z"),
};

type Milestone = typeof STARTING;
type Data = Record<string, unknown>;

const settings = (overrides: Data = {}) => ({
	invitations: false,
	expiring: true,
	starting: true,
	expiringLeadMin: 4320,
	startingLeadMin: 1440,
	consentVersion: 1,
	updatedAt: NOW,
	timeZone: "Europe/Madrid",
	...overrides,
});

const event = (eventId: string) => ({
	[`events/${eventId}`]: {
		startDate: Timestamp.fromDate(new Date("2026-07-10T16:00:00.000Z")),
		endDate: Timestamp.fromDate(new Date("2026-07-12T18:00:00.000Z")),
		allDay: false,
		memberIds: [UID, OTHER_UID],
	},
});

const reminder = (eventId: string, userId: string) => ({
	[`eventReminders/${eventId}_${userId}`]: { eventId, userId, notify: true },
});

const send = (
	eventId: string,
	userId: string,
	next: Milestone | null,
	sent: Milestone[] = [],
) => ({
	eventId,
	userId,
	kind: next?.kind ?? null,
	nextSendAt: next?.at ?? null,
	sent,
});

const stored = (
	eventId: string,
	userId: string,
	next: Milestone,
	sent: Milestone[] = [],
) => ({
	[`scheduledSends/${eventId}_${userId}`]: send(eventId, userId, next, sent),
});

/** In-memory slice of the admin Firestore API, keyed by document path. */
const fakeFirestore = (initial: Record<string, Data>) => {
	const docs = new Map<string, Data>(Object.entries(initial));
	const ref = (path: string) => ({
		path,
		id: path.split("/").at(-1) as string,
		get: async () => ({ data: () => docs.get(path) }),
		set: async (data: Data) => {
			docs.set(path, data);
		},
		delete: async () => {
			docs.delete(path);
		},
	});
	type Filter = (data: Data) => boolean;
	// No range operators: next to `array-contains` they need a composite index.
	const matching = (
		field: string,
		operator: string,
		value: unknown,
	): Filter => {
		if (operator === "==") return (data) => data[field] === value;
		if (operator !== "array-contains") {
			throw new Error(`Unsupported: ${operator}`);
		}
		return (data) => {
			const list = data[field];
			return Array.isArray(list) && list.includes(value);
		};
	};
	const query = (name: string, filters: Filter[]) => ({
		where: (field: string, operator: string, value: unknown) =>
			query(name, [...filters, matching(field, operator, value)]),
		select: () => query(name, filters),
		get: async () => ({
			docs: [...docs]
				.filter(
					([path, data]) =>
						path.startsWith(`${name}/`) &&
						filters.every((matches) => matches(data)),
				)
				.map(([path, data]) => ({
					id: ref(path).id,
					ref: ref(path),
					data: () => data,
				})),
		}),
	});
	const firestore = {
		collection: (name: string) => ({
			...query(name, []),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		runTransaction: async (run: (transaction: unknown) => unknown) => {
			let written = false;
			return run({
				get: async (target: { get(): Promise<unknown> }) => {
					// Firestore rejects a read after a write in a transaction.
					if (written) throw new Error("Read after write in a transaction");
					return target.get();
				},
				set: (target: { path: string }, data: Data) => {
					written = true;
					docs.set(target.path, data);
				},
				delete: (target: { path: string }) => {
					written = true;
					docs.delete(target.path);
				},
			});
		},
	};
	return {
		firestore: firestore as unknown as Firestore,
		put: (path: string, data: Data) => docs.set(path, data),
		remove: (path: string) => docs.delete(path),
		sends: () =>
			Object.fromEntries(
				[...docs].filter(([path]) => path.startsWith("scheduledSends/")),
			),
	};
};

const SETTINGS_PATH = `notificationSettings/${UID}`;

/** Two alerts of one person and one of another, with nothing scheduled. */
const twoPeople = () => ({
	...event(FIRST),
	...event(SECOND),
	...reminder(FIRST, UID),
	...reminder(SECOND, UID),
	...reminder(FIRST, OTHER_UID),
	[SETTINGS_PATH]: settings(),
	[`notificationSettings/${OTHER_UID}`]: settings(),
});

/** One alert of one person, with whatever else the case needs. */
const onePerson = (extra: Record<string, Data> = {}) => ({
	...event(FIRST),
	...reminder(FIRST, UID),
	[SETTINGS_PATH]: settings(),
	...extra,
});

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("handleSettingsWritten", () => {
	const settingsWritten = async (firestore: Firestore) => {
		const { handleSettingsWritten } = await load();
		await handleSettingsWritten(
			UID,
			createFirestoreScheduleDeps(firestore),
			transactionScope(firestore),
		);
	};

	it("schedules every alert of that person and of nobody else", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleSettingsWritten",
		);
		const db = fakeFirestore(twoPeople());

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual({
			...stored(FIRST, UID, STARTING),
			...stored(SECOND, UID, STARTING),
		});
	});

	it("recalculates each event once, in its own scope", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleSettingsWritten",
		);
		const { handleSettingsWritten } = await load();
		const db = fakeFirestore(twoPeople());
		const scope = transactionScope(db.firestore);
		const inScope = vi.fn<PersonScope>((run) => scope(run));

		await handleSettingsWritten(
			UID,
			createFirestoreScheduleDeps(db.firestore),
			inScope,
		);

		expect(inScope).toHaveBeenCalledTimes(2);
		expect(Object.keys(db.sends())).toHaveLength(2);
	});

	it("moves a pending send to the new lead time", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleSettingsWritten",
		);
		const db = fakeFirestore(
			onePerson({
				[SETTINGS_PATH]: settings({ startingLeadMin: 60, expiring: false }),
				...stored(FIRST, UID, STARTING),
			}),
		);

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual(stored(FIRST, UID, HOUR_BEFORE));
	});

	it("does not repeat what was already sent", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleSettingsWritten",
		);
		const db = fakeFirestore(
			onePerson(stored(FIRST, UID, EXPIRING, [STARTING])),
		);

		await settingsWritten(db.firestore);
		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual(stored(FIRST, UID, EXPIRING, [STARTING]));
	});

	it.each([
		["consent is withdrawn", settings({ consentVersion: 0 })],
		["the settings are deleted", undefined],
	])("drops pending sends, not history, when %s", async (_name, after) => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"handleSettingsWritten",
		);
		const db = fakeFirestore(
			onePerson({
				...event(SECOND),
				...reminder(SECOND, UID),
				...stored(FIRST, UID, EXPIRING, [STARTING]),
				...stored(SECOND, UID, STARTING),
			}),
		);
		if (after) db.put(SETTINGS_PATH, after);
		else db.remove(SETTINGS_PATH);

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual({
			[`scheduledSends/${FIRST}_${UID}`]: send(FIRST, UID, null, [STARTING]),
		});
	});
});

/** HU-1071: an event alerts without an `eventReminders` document. */
describe("handleSettingsWritten without reminders", () => {
	const settingsWritten = async (firestore: Firestore) => {
		const { handleSettingsWritten } = await load();
		await handleSettingsWritten(
			UID,
			createFirestoreScheduleDeps(firestore),
			transactionScope(firestore),
		);
	};

	/** One event of this person, with only what the case adds. */
	const member = (extra: Record<string, Data> = {}) => ({
		...event(FIRST),
		[SETTINGS_PATH]: settings(),
		...extra,
	});

	const owned = (eventId: string, userId: string, memberIds: string[]) => ({
		[`events/${eventId}`]: {
			...event(eventId)[`events/${eventId}`],
			userId,
			memberIds,
		},
	});

	it("schedules own and shared events, and no other", async () => {
		const db = fakeFirestore({
			...owned(FIRST, UID, [UID]),
			...owned(SECOND, OTHER_UID, [OTHER_UID, UID]),
			...owned("MARKER_EVENT_FOREIGN", OTHER_UID, [OTHER_UID]),
			[SETTINGS_PATH]: settings(),
			[`notificationSettings/${OTHER_UID}`]: settings(),
		});

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual({
			...stored(FIRST, UID, STARTING),
			...stored(SECOND, UID, STARTING),
		});
	});

	it("does not repeat what was already sent", async () => {
		const db = fakeFirestore(
			member({
				...event(SECOND),
				...stored(FIRST, UID, STARTING, [STARTING]),
			}),
		);

		await settingsWritten(db.firestore);
		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual({
			...stored(FIRST, UID, EXPIRING, [STARTING]),
			...stored(SECOND, UID, STARTING),
		});
	});

	it("drops pending sends, not history, when consent is withdrawn", async () => {
		const db = fakeFirestore(
			member({
				...event(SECOND),
				[SETTINGS_PATH]: settings({ consentVersion: 0 }),
				...stored(FIRST, UID, EXPIRING, [STARTING]),
				...stored(SECOND, UID, STARTING),
			}),
		);

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual({
			[`scheduledSends/${FIRST}_${UID}`]: send(FIRST, UID, null, [STARTING]),
		});
	});

	it("keeps a silenced event silent", async () => {
		const db = fakeFirestore(
			member({
				...event(SECOND),
				[`eventReminders/${FIRST}_${UID}`]: {
					eventId: FIRST,
					userId: UID,
					notify: false,
				},
			}),
		);

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual(stored(SECOND, UID, STARTING));
	});

	it("still covers a reminder of an event the person left", async () => {
		const db = fakeFirestore(
			member({
				...owned(SECOND, OTHER_UID, [OTHER_UID]),
				...reminder(SECOND, UID),
				...stored(SECOND, UID, STARTING),
			}),
		);

		await settingsWritten(db.firestore);

		expect(db.sends()).toEqual(stored(FIRST, UID, STARTING));
	});

	it("is what saving the settings runs", async () => {
		const db = fakeFirestore(member(event(SECOND)));
		current.firestore = db.firestore;
		const { onNotificationSettingsWritten } = await loadIndex();

		await onNotificationSettingsWritten.run({
			time: new Date().toISOString(),
			params: { userId: UID },
			data: {
				before: { exists: false, data: () => undefined },
				after: { exists: true, data: () => settings() },
			},
		});

		expect(db.sends()).toEqual({
			...stored(FIRST, UID, STARTING),
			...stored(SECOND, UID, STARTING),
		});
	});
});

describe("onNotificationSettingsWritten", () => {
	const snapshot = (data: Data | undefined) => ({
		exists: data !== undefined,
		data: () => data,
	});

	/** Delivers the write of this person's settings to the trigger. */
	const deliver = async (before: Data | undefined, after: Data) => {
		const { onNotificationSettingsWritten } = await loadIndex();
		await onNotificationSettingsWritten.run({
			time: new Date().toISOString(),
			params: { userId: UID },
			data: { before: snapshot(before), after: snapshot(after) },
		});
	};

	it("schedules an alert switched on before accepting notifications", async () => {
		await expect(import(INDEX_PATH)).resolves.toHaveProperty(
			"onNotificationSettingsWritten",
		);
		const { onEventReminderWritten } = await loadIndex();
		const db = fakeFirestore({ ...event(FIRST), ...reminder(FIRST, UID) });
		current.firestore = db.firestore;
		const data = { eventId: FIRST, userId: UID, notify: true };

		await onEventReminderWritten.run({
			time: new Date().toISOString(),
			params: { reminderId: `${FIRST}_${UID}` },
			data: { before: snapshot(undefined), after: snapshot(data) },
		});
		const beforeAccepting = db.sends();
		db.put(SETTINGS_PATH, settings());
		await deliver(undefined, settings());

		expect(beforeAccepting).toEqual({});
		expect(db.sends()).toEqual(stored(FIRST, UID, STARTING));
	});

	it("recalculates all the alerts of the person who saved", async () => {
		await expect(import(INDEX_PATH)).resolves.toHaveProperty(
			"onNotificationSettingsWritten",
		);
		const db = fakeFirestore(twoPeople());
		current.firestore = db.firestore;

		await deliver(settings({ consentVersion: 0 }), settings());

		expect(db.sends()).toEqual({
			...stored(FIRST, UID, STARTING),
			...stored(SECOND, UID, STARTING),
		});
	});

	it("listens to notificationSettings on the planu database", async () => {
		await expect(import(INDEX_PATH)).resolves.toHaveProperty(
			"onNotificationSettingsWritten",
		);
		const { onNotificationSettingsWritten } = await loadIndex();
		const { region, eventTrigger } = onNotificationSettingsWritten.__endpoint;

		expect(region).toEqual([FUNCTIONS_REGION]);
		expect(eventTrigger.eventType).toBe(
			"google.cloud.firestore.document.v1.written",
		);
		expect(eventTrigger.eventFilters.database).toBe("planu");
		expect(eventTrigger.eventFilterPathPatterns.document).toBe(
			"notificationSettings/{userId}",
		);
	});

	// HU-1089 reverses HU-1052: the deploy step accepts the failure policy.
	it("declares retry", async () => {
		await expect(import(INDEX_PATH)).resolves.toHaveProperty(
			"onNotificationSettingsWritten",
		);
		const { onNotificationSettingsWritten } = await loadIndex();

		expect(onNotificationSettingsWritten.__endpoint.eventTrigger.retry).toBe(
			true,
		);
	});
});
