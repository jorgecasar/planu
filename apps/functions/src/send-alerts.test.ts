import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import type { ScheduleDeps } from "./schedule-sends.js";

/**
 * HU-1020: every 15 minutes the due alerts are sent, one push per person and
 * run, only if the person still wants them; what was sent is recorded and the
 * next moment scheduled.
 */

type Data = Record<string, unknown>;

interface Push {
	tokens: string[];
	notification: { title: string; body: string };
	data?: Record<string, string>;
}

const NOW = new Date("2026-07-01T12:00:00.000Z");
/** The starting alert: 1 day before START, five minutes ago. */
const DUE_AT = new Date("2026-07-01T11:55:00.000Z");
const START = new Date("2026-07-02T11:55:00.000Z");
const END = new Date("2026-07-20T18:00:00.000Z");
/** The expiring alert: 1 day before END. */
const NEXT_AT = new Date("2026-07-19T18:00:00.000Z");

const ANA = "MARKER_UID_ANA";
const BEA = "MARKER_UID_BEA";
const EVENT_A = "MARKER_EVENT_A";
const EVENT_B = "MARKER_EVENT_B";
const SEND_ANA_A = `${EVENT_A}_${ANA}`;

const stamp = (date: Date) => Timestamp.fromDate(date);
const millis = (value: unknown): number | null => {
	if (value instanceof Date) return value.getTime();
	if (value instanceof Timestamp) return value.toMillis();
	return null;
};

const event = (over: Data = {}): Data => ({
	title: "MARKER_TITLE_EVENT",
	memberIds: [ANA, BEA],
	allDay: false,
	startDate: stamp(START),
	endDate: stamp(END),
	...over,
});

const settings = (over: Data = {}): Data => ({
	consentVersion: 1,
	starting: true,
	expiring: true,
	startingLeadMin: 1440,
	expiringLeadMin: 1440,
	timeZone: "Europe/Madrid",
	...over,
});

const reminder = (eventId: string, userId: string, notify = true): Data => ({
	eventId,
	userId,
	notify,
});

const due = (eventId: string, userId: string, over: Data = {}): Data => ({
	eventId,
	userId,
	kind: "starting",
	nextSendAt: stamp(DUE_AT),
	sent: [],
	...over,
});

/** Documents keyed by `collection/id`, with one alert due for each pair. */
const world = (...pairs: [eventId: string, userId: string][]) => {
	const docs: Record<string, Data> = {};
	for (const [eventId, userId] of pairs) {
		docs[`events/${eventId}`] = event();
		docs[`eventReminders/${eventId}_${userId}`] = reminder(eventId, userId);
		docs[`notificationSettings/${userId}`] = settings();
		docs[`scheduledSends/${eventId}_${userId}`] = due(eventId, userId);
	}
	return docs;
};

const fakeDeps = (initial: Record<string, Data>) => {
	const docs = new Map(Object.entries(initial));
	/** What the query saw: kept as it was, so a later run gets a stale list. */
	const listed = [...docs]
		.filter(([path]) => path.startsWith("scheduledSends/"))
		.map(([, data]) => ({ ...data }));
	/** Ids written by each transaction. */
	const transactions: string[][] = [];
	let queue: Promise<unknown> = Promise.resolve();

	/** One transaction at a time; like Firestore, no read after a write. */
	const inScope = (run: (scoped: ScheduleDeps) => Promise<void>) => {
		const written: string[] = [];
		transactions.push(written);
		const read = async (path: string) => {
			if (written.length > 0) throw new Error("Read after write");
			const data = docs.get(path);
			return data ? { ...data } : undefined;
		};
		const scoped: ScheduleDeps = {
			getEvent: (eventId) => read(`events/${eventId}`),
			getReminder: (eventId, userId) =>
				read(`eventReminders/${eventId}_${userId}`),
			listReminders: async () => [],
			getSettings: (userId) => read(`notificationSettings/${userId}`),
			getSend: (sendId) => read(`scheduledSends/${sendId}`),
			saveSend: async (sendId, send) => {
				written.push(sendId);
				docs.set(`scheduledSends/${sendId}`, { ...send });
			},
			deleteSend: async (sendId) => {
				written.push(sendId);
				docs.delete(`scheduledSends/${sendId}`);
			},
			now: () => NOW,
		};
		const result = queue.then(() => run(scoped));
		queue = result.catch(() => {});
		return result;
	};

	const pushes: Push[] = [];
	const deps = {
		listDueSends: vi.fn(async (_now: Date) => listed),
		inScope,
		listPushTokens: vi.fn(async (userId: string) => [
			`MARKER_DEVICE_${userId}`,
		]),
		messaging: {
			sendEachForMulticast: vi.fn(async (message: Push) => {
				pushes.push(message);
				return {
					responses: message.tokens.map(() => ({ success: true })),
					successCount: message.tokens.length,
				};
			}),
		},
		deletePushToken: vi.fn(async (_device: string) => {}),
		logError: vi.fn((_message: string, _error: Error) => {}),
		now: () => NOW,
	};

	/** The stored document with plain instants, whatever type was written. */
	const state = (sendId: string) => {
		const data = docs.get(`scheduledSends/${sendId}`);
		if (!data) return undefined;
		return {
			kind: data["kind"],
			nextSendAt: millis(data["nextSendAt"]),
			sent: (data["sent"] as Data[]).map((entry) => ({
				kind: entry["kind"],
				at: millis(entry["at"]),
			})),
		};
	};
	return { deps, pushes, transactions, state, docs };
};

const CLAIMED = { kind: "starting", at: DUE_AT.getTime() };
const FN = "handleSendAlerts";

describe("handleSendAlerts", () => {
	it("asks for what is due now and pushes it to the person's devices", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps, pushes } = fakeDeps(world([EVENT_A, ANA]));

		await handleSendAlerts(deps);

		expect(deps.listDueSends).toHaveBeenCalledWith(NOW);
		expect(deps.listPushTokens).toHaveBeenCalledWith(ANA);
		expect(pushes).toHaveLength(1);
		expect(pushes[0]?.tokens).toEqual([`MARKER_DEVICE_${ANA}`]);
		expect(pushes[0]?.data).toEqual({ kind: "starting", eventId: EVENT_A });
		// Generic text: no event nor personal data on a lock screen.
		expect(pushes[0]?.notification.title).toBe("Planu");
		expect(pushes[0]?.notification.body).toEqual(expect.any(String));
		expect(pushes[0]?.notification.body).not.toBe("");
		expect(JSON.stringify(pushes[0]?.notification)).not.toContain("MARKER_");
	});

	// HU-1070: a dated event alerts without a per-event switch.
	it("pushes a due alert of an event without a reminder", async () => {
		const { handleSendAlerts } = await import("./send-alerts.js");
		const docs = world([EVENT_A, ANA]);
		delete docs[`eventReminders/${SEND_ANA_A}`];
		const { deps, pushes, state } = fakeDeps(docs);

		await handleSendAlerts(deps);

		expect(pushes.map((p) => p.tokens)).toEqual([[`MARKER_DEVICE_${ANA}`]]);
		expect(state(SEND_ANA_A)).toEqual({
			kind: "expiring",
			nextSendAt: NEXT_AT.getTime(),
			sent: [CLAIMED],
		});
	});

	it("sends one push per person, after claiming each document on its own", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps, state, transactions } = fakeDeps(
			world([EVENT_A, ANA], [EVENT_B, ANA], [EVENT_A, BEA]),
		);
		const sendB = `${EVENT_B}_${ANA}`;
		const sent: [string, unknown, unknown][] = [];
		deps.messaging.sendEachForMulticast.mockImplementation(async (message) => {
			const claimed = [state(SEND_ANA_A)?.sent, state(sendB)?.sent];
			sent.push([message.tokens.join(), message.data, claimed]);
			return {
				responses: message.tokens.map(() => ({ success: true })),
				successCount: message.tokens.length,
			};
		});

		await handleSendAlerts(deps);

		const claims = [[CLAIMED], [CLAIMED]];
		expect(sent.sort()).toEqual([
			[`MARKER_DEVICE_${ANA}`, { count: "2", kind: "starting" }, claims],
			[`MARKER_DEVICE_${BEA}`, { kind: "starting", eventId: EVENT_A }, claims],
		]);
		expect(transactions.filter((ids) => ids.length > 0).sort()).toEqual([
			[SEND_ANA_A],
			[`${EVENT_A}_${BEA}`],
			[sendB],
		]);
	});

	it("records what was sent, keeping the history, and schedules the next moment", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const earlier = new Date("2026-06-01T10:00:00.000Z");
		const docs = world([EVENT_A, ANA]);
		docs[`scheduledSends/${SEND_ANA_A}`] = due(EVENT_A, ANA, {
			sent: [{ kind: "starting", at: stamp(earlier) }],
		});
		const { deps, state } = fakeDeps(docs);

		await handleSendAlerts(deps);

		expect(state(SEND_ANA_A)).toEqual({
			kind: "expiring",
			nextSendAt: NEXT_AT.getTime(),
			sent: [{ kind: "starting", at: earlier.getTime() }, CLAIMED],
		});
	});

	it("never sends the same milestone again, even after a failed push", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps, state } = fakeDeps(world([EVENT_A, ANA]));
		deps.messaging.sendEachForMulticast.mockRejectedValue(
			new Error("MARKER_PUSH_DOWN"),
		);

		// The list stays stale: every run sees the same document as due.
		await Promise.allSettled([handleSendAlerts(deps), handleSendAlerts(deps)]);
		await handleSendAlerts(deps);

		expect(deps.messaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
		expect(state(SEND_ANA_A)?.sent).toEqual([CLAIMED]);
	});

	// HU-1087: a write between the scheduled instant and the run must not lose it.
	it("sends once a due alert that was recalculated before the run", async () => {
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { handleReminderWritten } = await import("./schedule-sends.js");
		const { deps, pushes, state } = fakeDeps(world([EVENT_A, ANA]));

		await deps.inScope((scoped) => handleReminderWritten(EVENT_A, ANA, scoped));
		await handleSendAlerts(deps);
		await handleSendAlerts(deps);

		expect(pushes.map((p) => p.tokens)).toEqual([[`MARKER_DEVICE_${ANA}`]]);
		expect(state(SEND_ANA_A)).toEqual({
			kind: "expiring",
			nextSendAt: NEXT_AT.getTime(),
			sent: [CLAIMED],
		});
	});

	it.each<[string, string, Data | undefined]>([
		["the event is gone", `events/${EVENT_A}`, undefined],
		[
			"the person is no longer a member",
			`events/${EVENT_A}`,
			event({ memberIds: [BEA] }),
		],
		[
			"the reminder is off",
			`eventReminders/${SEND_ANA_A}`,
			reminder(EVENT_A, ANA, false),
		],
		[
			"consent is withdrawn",
			`notificationSettings/${ANA}`,
			settings({ consentVersion: 0 }),
		],
		[
			"that kind of alert is disabled",
			`notificationSettings/${ANA}`,
			settings({ starting: false }),
		],
	])("sends nothing and stops being due when %s", async (_case, path, data) => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps, pushes, state, docs } = fakeDeps(world([EVENT_A, ANA]));
		if (data) docs.set(path, data);
		else docs.delete(path);

		await handleSendAlerts(deps);

		expect(pushes).toEqual([]);
		// Deleted, or recalculated: nothing due and nothing recorded as sent.
		const after = state(SEND_ANA_A);
		const next = after?.nextSendAt ?? null;
		expect(next === null || next > NOW.getTime()).toBe(true);
		expect(after?.sent ?? []).toEqual([]);
	});

	it("claims but does not push for a person without devices", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps, pushes, state } = fakeDeps(world([EVENT_A, ANA]));
		deps.listPushTokens.mockResolvedValue([]);

		await handleSendAlerts(deps);

		expect(pushes).toEqual([]);
		expect(state(SEND_ANA_A)?.sent).toEqual([CLAIMED]);
	});

	it("deletes a device that is no longer registered", async () => {
		await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { deps } = fakeDeps(world([EVENT_A, ANA]));
		const error = { code: "messaging/registration-token-not-registered" };
		const gone = { responses: [{ success: false, error }], successCount: 0 };
		deps.messaging.sendEachForMulticast.mockResolvedValue(gone);

		await handleSendAlerts(deps);

		expect(deps.deletePushToken).toHaveBeenCalledWith(`MARKER_DEVICE_${ANA}`);
	});

	it.each(["devices cannot be read", "history is broken"])(
		"serves the others, then fails the run, when a person's %s",
		async (failure) => {
			await expect(import("./send-alerts.js")).resolves.toHaveProperty(FN);
			const { handleSendAlerts } = await import("./send-alerts.js");
			const both = world([EVENT_A, ANA], [EVENT_A, BEA]);
			const { deps, pushes, docs } = fakeDeps(both);
			if (failure === "history is broken") {
				const broken = due(EVENT_A, ANA, { sent: "MARKER_BROKEN" });
				docs.set(`scheduledSends/${SEND_ANA_A}`, broken);
			} else {
				deps.listPushTokens.mockImplementation(async (uid) => {
					if (uid === ANA) throw new Error("MARKER_TOKENS_DOWN");
					return [`MARKER_DEVICE_${uid}`];
				});
			}

			await expect(handleSendAlerts(deps)).rejects.toThrow();

			expect(pushes.map((p) => p.tokens)).toEqual([[`MARKER_DEVICE_${BEA}`]]);
			expect(deps.logError).toHaveBeenCalled();
		},
	);
});

// HU-1090: what the server sends is what the service worker reads.
describe("alert push data, as noticeOf reads it", () => {
	type Kind = "starting" | "expiring";

	const EARLIER = new Date("2026-05-31T11:55:00.000Z");

	/** Ana has one due alert of each kind given, one event per kind. */
	const anaWorld = (...kinds: Kind[]) => {
		const ids = kinds.map((_kind, i) => (i === 0 ? EVENT_A : EVENT_B));
		const docs = world(...ids.map((id): [string, string] => [id, ANA]));
		for (const [i, id] of ids.entries()) {
			if (kinds[i] !== "expiring") continue;
			// Ends when the others start, so its expiring alert is due now.
			docs[`events/${id}`] = event({
				startDate: stamp(new Date("2026-06-01T11:55:00.000Z")),
				endDate: stamp(START),
			});
			docs[`scheduledSends/${id}_${ANA}`] = due(id, ANA, {
				kind: "expiring",
				sent: [{ kind: "starting", at: stamp(EARLIER) }],
			});
		}
		return docs;
	};

	/** The web copy, loaded by URL: `apps/functions` cannot import the web app. */
	const loadWorker = () =>
		import(
			new URL(
				"../../web/src/infrastructure/service-worker/push-alerts.ts",
				import.meta.url,
			).href
		);

	it.each<[Kind, string, string]>([
		["starting", "A plan is about to start", "Un plan está a punto de empezar"],
		[
			"expiring",
			"A plan is about to expire",
			"Un plan está a punto de caducar",
		],
	])(
		"one %s alert names its kind and opens the event",
		async (kind, en, es) => {
			const { handleSendAlerts } = await import("./send-alerts.js");
			const { noticeOf, TEXTS } = await loadWorker();
			const { deps, pushes } = fakeDeps(anaWorld(kind));

			await handleSendAlerts(deps);

			expect(pushes.map((p) => p.data)).toEqual([{ kind, eventId: EVENT_A }]);
			const notice = noticeOf(pushes[0]?.data);
			expect(notice.body(TEXTS.en)).toBe(en);
			expect(notice.body(TEXTS.es)).toBe(es);
			expect(notice.target).toEqual({ eventId: EVENT_A });
		},
	);

	it.each<[string, Kind[], Record<string, string>, string]>([
		[
			"all starting",
			["starting", "starting"],
			{ count: "2", kind: "starting" },
			"2 plans are about to start",
		],
		[
			"all expiring",
			["expiring", "expiring"],
			{ count: "2", kind: "expiring" },
			"2 plans are about to expire",
		],
		["mixed", ["starting", "expiring"], { count: "2" }, "2 plan alerts"],
	])("several alerts, %s, are counted and open home", async (...row) => {
		const [, kinds, data, text] = row;
		const { handleSendAlerts } = await import("./send-alerts.js");
		const { noticeOf, TEXTS } = await loadWorker();
		const { deps, pushes } = fakeDeps(anaWorld(...kinds));

		await handleSendAlerts(deps);

		expect(pushes.map((p) => p.data)).toEqual([data]);
		const notice = noticeOf(pushes[0]?.data);
		expect(notice.body(TEXTS.en)).toBe(text);
		expect(notice.target).toEqual({ home: true });
	});

	it("counts and names only what was claimed", async () => {
		const { handleSendAlerts } = await import("./send-alerts.js");
		const docs = anaWorld("starting", "expiring");
		docs[`eventReminders/${EVENT_B}_${ANA}`] = reminder(EVENT_B, ANA, false);
		const { deps, pushes } = fakeDeps(docs);

		await handleSendAlerts(deps);

		expect(pushes.map((p) => p.data)).toEqual([
			{ kind: "starting", eventId: EVENT_A },
		]);
	});
});

describe("listDueSends", () => {
	it("reads the scheduledSends whose nextSendAt is now or earlier", async () => {
		const path: string = "./firestore-schedule-store.js";
		await expect(import(path)).resolves.toHaveProperty("listDueSends");
		const { listDueSends } = await import(path);
		const found = due(EVENT_A, ANA);
		const get = async () => ({ docs: [{ data: () => found }] });
		const where = vi.fn((..._filter: unknown[]) => ({ get }));
		const collection = vi.fn((_name: string) => ({ where }));

		const db = { collection } as unknown as Firestore;
		const result = await listDueSends(db, NOW);

		expect(collection).toHaveBeenCalledWith("scheduledSends");
		expect(where).toHaveBeenCalledWith("nextSendAt", "<=", NOW);
		expect(result).toEqual([found]);
	});
});

describe("sendDueAlerts", () => {
	it("is scheduled on the quarter hours in the functions region, without retries", async () => {
		await expect(import("./index.js")).resolves.toHaveProperty("sendDueAlerts");
		const exported: Record<string, unknown> = await import("./index.js");
		const { FUNCTIONS_REGION } = await import("./region.js");
		const endpoint = (
			exported["sendDueAlerts"] as {
				__endpoint: {
					region: string[];
					scheduleTrigger: {
						schedule: string;
						retryConfig?: { retryCount?: unknown };
					};
				};
			}
		).__endpoint;

		expect(endpoint.region).toEqual([FUNCTIONS_REGION]);
		expect(endpoint.scheduleTrigger.schedule).toBe("*/15 * * * *");
		expect(typeof endpoint.scheduleTrigger.retryConfig?.retryCount).not.toBe(
			"number",
		);
	});
});
