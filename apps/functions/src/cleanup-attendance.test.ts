import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import {
	createFirestoreScheduleDeps,
	transactionScope,
} from "./firestore-schedule-store.js";
import { handleEventWritten } from "./schedule-sends.js";
import { sweepReferences } from "./sweep-references.js";

/**
 * HU-1322: deleting an account (`sweepReferences`), deleting a plan, or
 * leaving / being removed from a plan removes the matching `eventAttendance`
 * documents, and each cleanup can be repeated without failing.
 */

type Data = Record<string, unknown>;
interface Ref {
	path: string;
}

interface FakeFirestoreOptions {
	failDeletePath?: string;
}

/** In-memory slice of the admin Firestore API, keyed by document path. */
const fakeFirestore = (
	initial: Record<string, Data>,
	options: FakeFirestoreOptions = {},
) => {
	const docs = new Map<string, Data>(
		Object.entries(initial).map(([path, data]) => [path, { ...data }]),
	);
	const remove = async (ref: Ref) => {
		if (options.failDeletePath === ref.path) {
			throw new Error("MARKER_DELETE_ATTENDANCE_FAILED");
		}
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
	const query = (
		name: string,
		filters: ReadonlyArray<readonly [string, string, unknown]>,
	) => ({
		where: (field: string, operator: string, value: unknown) =>
			query(name, [...filters, [field, operator, value]]),
		select: () => query(name, filters),
		get: async () => {
			const found = [...docs]
				.filter(
					([path, data]) =>
						path.startsWith(`${name}/`) &&
						filters.every(([field, operator, value]) => {
							if (operator === "==") return data[field] === value;
							if (operator === "array-contains") {
								const current = data[field];
								return Array.isArray(current) && current.includes(value);
							}
							throw new Error(`Unsupported operator: ${operator}`);
						}),
				)
				.map(([path]) => snapshot(path));
			return { docs: found, size: found.length, empty: found.length === 0 };
		},
	});
	const writer = () => {
		const pending: Promise<unknown>[] = [];
		return {
			delete: (target: Ref) => {
				const run = remove(target);
				pending.push(run);
				return run;
			},
			set: (target: Ref, data: Data) => {
				const run = write(target, data);
				pending.push(run);
				return run;
			},
			update: (target: Ref, data: Data) => {
				const run = merge(target, data);
				pending.push(run);
				return run;
			},
			flush: async () => {
				await Promise.all(pending);
			},
			close: async () => {
				await Promise.all(pending);
			},
			commit: async () => {
				await Promise.all(pending);
			},
		};
	};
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

const EVENT = "MARKER_EVENT_1322";
const OTHER_EVENT = "MARKER_EVENT_OTHER_1322";
const OWNER = "MARKER_UID_OWNER_1322";
const GONE = "MARKER_UID_GONE_1322";
const STAYING = "MARKER_UID_STAYING_1322";
const UPDATED_AT = Timestamp.fromDate(new Date("2026-07-09T16:00:00.000Z"));

const attendance = (
	eventId: string,
	userId: string,
	answer: "yes" | "no" = "yes",
	guests?: number,
) => ({
	[`eventAttendance/${eventId}_${userId}`]: {
		eventId,
		userId,
		answer,
		updatedAt: UPDATED_AT,
		...(guests === undefined ? {} : { guests }),
	},
});

const event = (eventId: string, ...memberIds: string[]) => ({
	[`events/${eventId}`]: { userId: OWNER, memberIds, allDay: false },
});

/** What the `onEventWritten` trigger runs for `EVENT`. */
const eventWritten = (firestore: Firestore) =>
	handleEventWritten(
		EVENT,
		createFirestoreScheduleDeps(firestore),
		transactionScope(firestore),
	);

describe("deleting an account (sweepReferences)", () => {
	it("deletes all eventAttendance answers of the deleted account and keeps everyone else's", async () => {
		const others = {
			...attendance(EVENT, OWNER, "yes", 2),
			...attendance(EVENT, STAYING, "no"),
			...attendance(EVENT, `${GONE}_2`, "yes", 1),
			...attendance(OTHER_EVENT, OWNER, "yes"),
		};
		const db = fakeFirestore({
			...attendance(EVENT, GONE, "yes", 3),
			...attendance(OTHER_EVENT, GONE, "no"),
			...others,
		});

		await sweepReferences(GONE, { firestore: db.firestore });

		expect(db.paths()).toEqual(Object.keys(others).sort());
	});

	it("can be repeated without failing after the account's answers are already gone", async () => {
		const others = {
			...attendance(EVENT, OWNER, "yes", 1),
		};
		const db = fakeFirestore({
			...attendance(EVENT, GONE, "yes", 2),
			...others,
		});

		await sweepReferences(GONE, { firestore: db.firestore });
		await expect(
			sweepReferences(GONE, { firestore: db.firestore }),
		).resolves.toBeUndefined();

		expect(db.paths()).toEqual(Object.keys(others).sort());
	});

	it("propagates a Firestore failure when deleting an attendance answer fails", async () => {
		const db = fakeFirestore(
			{
				...attendance(EVENT, GONE, "yes", 2),
			},
			{ failDeletePath: `eventAttendance/${EVENT}_${GONE}` },
		);

		await expect(
			sweepReferences(GONE, { firestore: db.firestore }),
		).rejects.toThrow("MARKER_DELETE_ATTENDANCE_FAILED");
	});
});

describe("deleting a plan (onEventWritten)", () => {
	const otherPlanDocs = {
		...event(OTHER_EVENT, OWNER, GONE),
		...attendance(OTHER_EVENT, OWNER, "yes", 1),
		...attendance(OTHER_EVENT, GONE, "no"),
	};

	it("deletes all eventAttendance answers of the deleted plan and keeps answers of other plans", async () => {
		const db = fakeFirestore({
			...attendance(EVENT, OWNER, "yes", 2),
			...attendance(EVENT, GONE, "yes", 1),
			...attendance(EVENT, STAYING, "no"),
			...otherPlanDocs,
		});

		await eventWritten(db.firestore);

		expect(db.paths()).toEqual(Object.keys(otherPlanDocs).sort());
	});

	it("can be repeated without failing after the plan's answers are already deleted", async () => {
		const db = fakeFirestore({
			...attendance(EVENT, OWNER, "yes"),
			...attendance(EVENT, GONE, "no"),
			...otherPlanDocs,
		});

		await eventWritten(db.firestore);
		await expect(eventWritten(db.firestore)).resolves.toBeUndefined();

		expect(db.paths()).toEqual(Object.keys(otherPlanDocs).sort());
	});
});

describe("leaving or being removed from a plan (onEventWritten)", () => {
	const staying = {
		...event(EVENT, OWNER, STAYING),
		...attendance(EVENT, OWNER, "yes", 2),
		...attendance(EVENT, STAYING, "no"),
		...event(OTHER_EVENT, OWNER, GONE),
		...attendance(OTHER_EVENT, GONE, "yes", 1),
	};

	it("deletes only the departed person's answer for that plan", async () => {
		const db = fakeFirestore({
			...staying,
			...attendance(EVENT, GONE, "yes", 3),
		});

		await eventWritten(db.firestore);

		expect(db.paths()).toEqual(Object.keys(staying).sort());
	});

	it("can be repeated without failing once the departed person's answer is gone", async () => {
		const db = fakeFirestore({
			...staying,
			...attendance(EVENT, GONE, "no"),
		});

		await eventWritten(db.firestore);
		await expect(eventWritten(db.firestore)).resolves.toBeUndefined();

		expect(db.paths()).toEqual(Object.keys(staying).sort());
	});
});
