import { describe, expect, it } from "vitest";

const MODULE = "../../../../scripts/seed-writes.js";

type Quota = {
	events: number;
	lastEventId: string;
};

type StoredEvent = {
	id: string;
	fields: Record<
		string,
		{ stringValue?: unknown; arrayValue?: unknown; mapValue?: unknown }
	>;
};

type FirestoreWrite =
	| { update: { document: { name: string; fields: Record<string, unknown> } } }
	| { delete: { name: string } };

type SeedWritesModule = {
	createEventWrites: (
		uid: string,
		event: StoredEvent,
		previousQuota?: Quota | null,
	) => FirestoreWrite[];
	deleteEventWrites: (
		uid: string,
		eventId: string,
		previousQuota?: Quota | null,
	) => FirestoreWrite[];
};

function eventName(eventId: string) {
	return `projects/demo-planu/databases/planu/documents/events/${eventId}`;
}

function quotaName(uid: string) {
	return `projects/demo-planu/databases/planu/documents/userQuotas/${uid}`;
}

function quotaFields(events: number, lastEventId: string) {
	return {
		events: { integerValue: String(events) },
		lastEventId: { stringValue: lastEventId },
	};
}

describe("seed-writes", () => {
	const uid = "MARKER_UID_HU1144";
	const eventId = "MARKER_EVENT_HU1144";
	const previousQuota: Quota = {
		events: 2,
		lastEventId: "MARKER_OLD_EVENT_HU1144",
	};

	const event: StoredEvent = {
		id: eventId,
		fields: {
			title: { stringValue: "Taller de cerámica" },
			userId: { stringValue: uid },
			memberIds: { arrayValue: { values: [{ stringValue: uid }] } },
			roles: { mapValue: { fields: {} } },
		},
	};

	it("loads the seed-writes module", async () => {
		const mod = await import(/* @vite-ignore */ MODULE).catch(() => undefined);
		expect(mod).toBeDefined();
	});

	it("creates the event and moves the quota up by one, naming the new event", async () => {
		await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
			"createEventWrites",
		);
		const { createEventWrites } = (await import(
			/* @vite-ignore */ MODULE
		)) as SeedWritesModule;
		const writes = createEventWrites(uid, event, previousQuota);

		expect(writes).toHaveLength(2);

		const eventWrite = writes[0] as FirestoreWrite;
		expect("update" in eventWrite).toBe(true);
		if (!("update" in eventWrite)) throw new Error("expected an update write");
		expect(eventWrite.update.document.name).toBe(eventName(eventId));
		expect(eventWrite.update.document.fields).toEqual(event.fields);

		const quotaWrite = writes[1] as FirestoreWrite;
		expect("update" in quotaWrite).toBe(true);
		if (!("update" in quotaWrite)) throw new Error("expected an update write");
		expect(quotaWrite.update.document.name).toBe(quotaName(uid));
		expect(quotaWrite.update.document.fields).toEqual(quotaFields(3, eventId));
	});

	it("creates the first event when there is no quota document yet", async () => {
		await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
			"createEventWrites",
		);
		const { createEventWrites } = (await import(
			/* @vite-ignore */ MODULE
		)) as SeedWritesModule;
		const writes = createEventWrites(uid, event, undefined);

		expect(writes).toHaveLength(2);

		const quotaWrite = writes[1] as FirestoreWrite;
		expect("update" in quotaWrite).toBe(true);
		if (!("update" in quotaWrite)) throw new Error("expected an update write");
		expect(quotaWrite.update.document.name).toBe(quotaName(uid));
		expect(quotaWrite.update.document.fields).toEqual(quotaFields(1, eventId));
	});

	it("deletes the event and moves the quota down by one", async () => {
		await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
			"deleteEventWrites",
		);
		const { deleteEventWrites } = (await import(
			/* @vite-ignore */ MODULE
		)) as SeedWritesModule;
		const writes = deleteEventWrites(uid, eventId, previousQuota);

		expect(writes).toHaveLength(2);

		const eventWrite = writes[0] as FirestoreWrite;
		expect("delete" in eventWrite).toBe(true);
		if (!("delete" in eventWrite)) throw new Error("expected a delete write");
		expect(eventWrite.delete.name).toBe(eventName(eventId));

		const quotaWrite = writes[1] as FirestoreWrite;
		expect("update" in quotaWrite).toBe(true);
		if (!("update" in quotaWrite)) throw new Error("expected an update write");
		expect(quotaWrite.update.document.name).toBe(quotaName(uid));
		expect(quotaWrite.update.document.fields).toEqual(quotaFields(1, eventId));
	});
});
