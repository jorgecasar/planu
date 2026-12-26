import type { Firestore, Transaction } from "firebase-admin/firestore";
import { afterEach, describe, expect, it, vi } from "vitest";

// Typed as `string`, and loaded with `import()` inside an assertion.
const MODULE_PATH: string = "./firestore-schedule-store.js";
const load = async (): Promise<
	typeof import("./firestore-schedule-store.js")
> => await import(MODULE_PATH);

const EVENT_ID = "MARKER_EVENT";
const UID = "MARKER_UID_A";
const SEND_ID = `${EVENT_ID}_${UID}`;
const SEND_PATH = `scheduledSends/${SEND_ID}`;

const SEND = {
	eventId: EVENT_ID,
	userId: UID,
	kind: "starting" as const,
	nextSendAt: new Date("2026-07-09T16:00:00.000Z"),
	sent: [],
};

/** Records which path each read and write touches, and through what. */
const fakeFirestore = (documents: Record<string, unknown> = {}) => {
	const snapshot = (path: string) => ({ data: () => documents[path] });
	const direct = {
		get: vi.fn(async (path: string) => snapshot(path)),
		set: vi.fn(async (_path: string, _data: unknown) => {}),
		delete: vi.fn(async (_path: string) => {}),
	};
	const transaction = {
		get: vi.fn(async (ref: { path: string }) => snapshot(ref.path)),
		set: vi.fn((_ref: { path: string }, _data: unknown) => {}),
		delete: vi.fn((_ref: { path: string }) => {}),
	};
	const where = vi.fn((field: string, _operator: string, value: unknown) => ({
		get: async () => ({
			docs: Object.keys(documents)
				.filter(
					(path) =>
						path.startsWith("eventReminders/") &&
						(documents[path] as Record<string, unknown>)[field] === value,
				)
				.map(snapshot),
		}),
	}));
	const collection = vi.fn((name: string) => ({
		where,
		doc: (id: string) => {
			const path = `${name}/${id}`;
			return {
				path,
				get: () => direct.get(path),
				set: (data: unknown) => direct.set(path, data),
				delete: () => direct.delete(path),
			};
		},
	}));
	const runTransaction = vi.fn(
		async (run: (t: Transaction) => Promise<unknown>) =>
			await run(transaction as unknown as Transaction),
	);
	return {
		firestore: { collection, runTransaction } as unknown as Firestore,
		asTransaction: transaction as unknown as Transaction,
		direct,
		transaction,
		collection,
		where,
		runTransaction,
	};
};

const DOCUMENTS = {
	[`events/${EVENT_ID}`]: { title: "MARKER_EVENT_DOC" },
	[`eventReminders/${SEND_ID}`]: { eventId: EVENT_ID, userId: UID },
	"eventReminders/MARKER_OTHER_EVENT_A": { eventId: "MARKER_OTHER_EVENT" },
	[`notificationSettings/${UID}`]: { timeZone: "Europe/Madrid" },
	[SEND_PATH]: { sent: [] },
};

afterEach(() => {
	vi.useRealTimers();
});

describe("createFirestoreScheduleDeps", () => {
	it.each([
		["without a transaction", false],
		["inside a transaction", true],
	])("reads each document %s", async (_name, transactional) => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreScheduleDeps",
		);
		const { createFirestoreScheduleDeps } = await load();
		const fake = fakeFirestore(DOCUMENTS);
		const deps = createFirestoreScheduleDeps(
			fake.firestore,
			transactional ? fake.asTransaction : undefined,
		);

		const read = [
			await deps.getEvent(EVENT_ID),
			await deps.getReminder(EVENT_ID, UID),
			await deps.getSettings(UID),
			await deps.getSend(SEND_ID),
		];

		expect(read).toEqual([
			DOCUMENTS[`events/${EVENT_ID}`],
			DOCUMENTS[`eventReminders/${SEND_ID}`],
			DOCUMENTS[`notificationSettings/${UID}`],
			DOCUMENTS[SEND_PATH],
		]);
		expect(fake.transaction.get).toHaveBeenCalledTimes(transactional ? 4 : 0);
		expect(fake.direct.get).toHaveBeenCalledTimes(transactional ? 0 : 4);
	});

	it("lists only the reminders of the event", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreScheduleDeps",
		);
		const { createFirestoreScheduleDeps } = await load();
		const fake = fakeFirestore(DOCUMENTS);

		const reminders = await createFirestoreScheduleDeps(
			fake.firestore,
		).listReminders(EVENT_ID);

		expect(fake.collection).toHaveBeenCalledWith("eventReminders");
		expect(fake.where).toHaveBeenCalledWith("eventId", "==", EVENT_ID);
		expect(reminders).toEqual([DOCUMENTS[`eventReminders/${SEND_ID}`]]);
	});

	it("saves and deletes the send directly without a transaction", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreScheduleDeps",
		);
		const { createFirestoreScheduleDeps } = await load();
		const fake = fakeFirestore();
		const deps = createFirestoreScheduleDeps(fake.firestore);

		await deps.saveSend(SEND_ID, SEND);
		await deps.deleteSend(SEND_ID);

		expect(fake.direct.set).toHaveBeenCalledWith(SEND_PATH, SEND);
		expect(fake.direct.delete).toHaveBeenCalledWith(SEND_PATH);
	});

	it("saves and deletes the send through the transaction", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreScheduleDeps",
		);
		const { createFirestoreScheduleDeps } = await load();
		const fake = fakeFirestore();
		const deps = createFirestoreScheduleDeps(
			fake.firestore,
			fake.asTransaction,
		);

		await deps.saveSend(SEND_ID, SEND);
		await deps.deleteSend(SEND_ID);

		const ref = expect.objectContaining({ path: SEND_PATH });
		expect(fake.transaction.set).toHaveBeenCalledWith(ref, SEND);
		expect(fake.transaction.delete).toHaveBeenCalledWith(ref);
		expect(fake.direct.set).not.toHaveBeenCalled();
		expect(fake.direct.delete).not.toHaveBeenCalled();
	});

	it("tells the current time", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"createFirestoreScheduleDeps",
		);
		const { createFirestoreScheduleDeps } = await load();
		const now = new Date("2026-07-01T00:00:00.000Z");
		vi.useFakeTimers({ now });

		expect(
			createFirestoreScheduleDeps(fakeFirestore().firestore).now(),
		).toEqual(now);
	});
});

describe("transactionScope", () => {
	it("runs each call in its own transaction, with deps bound to it", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"transactionScope",
		);
		const { transactionScope } = await load();
		const fake = fakeFirestore(DOCUMENTS);
		const inScope = transactionScope(fake.firestore);

		for (let i = 0; i < 2; i++) {
			await inScope(async (deps) => {
				await deps.getSend(SEND_ID);
				await deps.saveSend(SEND_ID, SEND);
			});
		}

		expect(fake.runTransaction).toHaveBeenCalledTimes(2);
		expect(fake.transaction.get).toHaveBeenCalledTimes(2);
		expect(fake.transaction.set).toHaveBeenCalledTimes(2);
		expect(fake.direct.get).not.toHaveBeenCalled();
		expect(fake.direct.set).not.toHaveBeenCalled();
	});
});
