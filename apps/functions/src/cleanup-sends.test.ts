import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import {
	createFirestoreScheduleDeps,
	transactionScope,
} from "./firestore-schedule-store.js";
import { handleEventWritten } from "./schedule-sends.js";
import { sweepOwnedData } from "./sweep-owned-data.js";

/**
 * HU-1049: deleting an event, removing a member or deleting an account removes
 * the matching `eventReminders` and `scheduledSends` documents. Asserted on what
 * is left in the database, so the way of deleting is free.
 */

type Data = Record<string, unknown>;
interface Ref {
	path: string;
}

/** In-memory slice of the admin Firestore API, keyed by document path. */
const fakeFirestore = (initial: Record<string, Data>) => {
	const docs = new Map<string, Data>(Object.entries(initial));
	const remove = async (ref: Ref) => {
		docs.delete(ref.path);
	};
	const write = async (ref: Ref, data: Data) => {
		docs.set(ref.path, { ...data });
	};
	const merge = async (ref: Ref, data: Data) => {
		docs.set(ref.path, { ...docs.get(ref.path), ...data });
	};
	const ref = (path: string) => {
		const self = {
			path,
			id: path.split("/").at(-1) as string,
			get: async () => snapshot(path),
			set: (data: Data) => write(self, data),
			update: (data: Data) => merge(self, data),
			delete: () => remove(self),
		};
		return self;
	};
	const snapshot = (path: string) => {
		const data = docs.get(path);
		return {
			exists: data !== undefined,
			id: path.split("/").at(-1) as string,
			ref: ref(path),
			data: () => (data ? { ...data } : undefined),
			get: (field: string) => data?.[field],
		};
	};
	const query = (name: string, filters: [string, unknown][]) => ({
		where: (field: string, operator: string, value: unknown) => {
			if (operator !== "==") throw new Error(`Unsupported: ${operator}`);
			return query(name, [...filters, [field, value]]);
		},
		select: () => query(name, filters),
		get: async () => {
			const found = [...docs]
				.filter(
					([path, data]) =>
						path.startsWith(`${name}/`) &&
						filters.every(([field, value]) => data[field] === value),
				)
				.map(([path]) => snapshot(path));
			return { docs: found, size: found.length, empty: found.length === 0 };
		},
	});
	const writer = () => ({
		delete: remove,
		set: write,
		update: merge,
		flush: async () => {},
		close: async () => {},
		commit: async () => {},
	});
	const firestore = {
		collection: (name: string) => ({
			...query(name, []),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		doc: ref,
		batch: writer,
		bulkWriter: writer,
		runTransaction: async (run: (transaction: unknown) => unknown) => {
			let written = false;
			const mutate =
				<A extends unknown[]>(apply: (...args: A) => unknown) =>
				(...args: A) => {
					written = true;
					void apply(...args);
				};
			return run({
				get: async (target: { get(): Promise<unknown> }) => {
					// Firestore rejects a read after a write in a transaction.
					if (written) throw new Error("Read after write in a transaction");
					return target.get();
				},
				set: mutate(write),
				update: mutate(merge),
				delete: mutate(remove),
			});
		},
	};
	return {
		firestore: firestore as unknown as Firestore,
		paths: () => [...docs.keys()].sort(),
	};
};

const EVENT = "MARKER_EVENT";
const OTHER_EVENT = "MARKER_EVENT_OTHER";
const OWNER = "MARKER_UID_OWNER";
const GONE = "MARKER_UID_GONE";

const AT = Timestamp.fromDate(new Date("2026-07-09T16:00:00.000Z"));

const reminder = (eventId: string, userId: string) => ({
	[`eventReminders/${eventId}_${userId}`]: { eventId, userId, notify: true },
});

/** With history, so a recalculation alone would keep the document. */
const send = (eventId: string, userId: string) => ({
	[`scheduledSends/${eventId}_${userId}`]: {
		eventId,
		userId,
		kind: "starting",
		nextSendAt: AT,
		sent: [{ kind: "starting", at: AT }],
	},
});

const event = (eventId: string, ...memberIds: string[]) => ({
	[`events/${eventId}`]: { userId: OWNER, memberIds, allDay: false },
});

/** What the `onEventWritten` trigger runs. */
const eventWritten = (firestore: Firestore) =>
	handleEventWritten(
		EVENT,
		createFirestoreScheduleDeps(firestore),
		transactionScope(firestore),
	);

const OTHER_EVENT_DOCS = {
	...event(OTHER_EVENT, OWNER, GONE),
	...reminder(OTHER_EVENT, GONE),
	...send(OTHER_EVENT, GONE),
};
const OTHER_EVENT_PATHS = Object.keys(OTHER_EVENT_DOCS);

describe("deleting an event", () => {
	it("removes everyone's reminders and sends of that event, also on a rerun", async () => {
		const db = fakeFirestore({
			...reminder(EVENT, OWNER),
			...send(EVENT, OWNER),
			...reminder(EVENT, GONE),
			// A send whose reminder is already gone.
			...send(EVENT, "MARKER_UID_NO_REMINDER"),
			...OTHER_EVENT_DOCS,
		});

		await eventWritten(db.firestore);
		await eventWritten(db.firestore);

		expect(db.paths()).toEqual([...OTHER_EVENT_PATHS].sort());
	});
});

describe("removing a member", () => {
	const staying = {
		...event(EVENT, OWNER),
		...reminder(EVENT, OWNER),
		...send(EVENT, OWNER),
		...OTHER_EVENT_DOCS,
	};

	it.each([
		["reminder and send", { ...reminder(EVENT, GONE), ...send(EVENT, GONE) }],
		["send left without a reminder", send(EVENT, GONE)],
	])("removes their %s and nobody else's", async (_name, leftovers) => {
		const db = fakeFirestore({ ...staying, ...leftovers });

		await eventWritten(db.firestore);

		expect(db.paths()).toEqual(Object.keys(staying).sort());
	});
});

describe("deleting an account", () => {
	it("removes that account's reminders and sends and no others", async () => {
		const others = {
			...reminder(EVENT, OWNER),
			...send(EVENT, OWNER),
			...reminder(EVENT, `${GONE}_2`),
			...send(EVENT, `${GONE}_2`),
		};
		const db = fakeFirestore({
			...reminder(EVENT, GONE),
			...send(EVENT, GONE),
			...reminder(OTHER_EVENT, GONE),
			// A send whose reminder the web client already deleted.
			...send("MARKER_EVENT_THIRD", GONE),
			...others,
		});
		const bucket = { deleteFiles: async () => {} };

		await sweepOwnedData(GONE, { firestore: db.firestore, bucket });

		expect(db.paths()).toEqual(Object.keys(others).sort());
	});
});
