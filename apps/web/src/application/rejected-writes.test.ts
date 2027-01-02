import { describe, expect, test, vi } from "vitest";
import type { PlanuEvent, StoredEvent } from "../domain/event.js";
import type { ErrorReporterPort } from "./ports/error-reporter.js";

type RejectedWriteOperation = "create" | "update";

interface RejectedWrite {
	readonly id: string;
	readonly ownerUid: string;
	readonly operation: RejectedWriteOperation;
	readonly editingId?: string;
	readonly values: PlanuEvent;
	readonly errorCode?: string;
	readonly failedAt: number;
}

interface RejectedWritesStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

interface RejectedWritesController {
	readonly items: readonly RejectedWrite[];
	subscribe(listener: () => void): () => void;
	setOwner(uid: string | null | undefined): void;
	trackPending(entry: {
		ownerUid: string;
		operation: RejectedWriteOperation;
		editingId?: string;
		values: PlanuEvent;
	}): string;
	confirmPending(pendingId: string): void;
	recordRejected(pendingId: string, error: unknown): void;
	reconcileAfterReopen(
		ownerUid: string,
		serverEvents: readonly StoredEvent[],
	): void;
	retry(id: string): Promise<boolean>;
	discard(id: string): void;
}

interface RejectedWritesModule {
	createRejectedWrites: (deps: {
		storage?: RejectedWritesStorage;
		errorReporter?: ErrorReporterPort;
		retrySave?: (entry: RejectedWrite) => Promise<void>;
		now?: () => number;
	}) => RejectedWritesController;
	formatRejectedWriteText: (entry: RejectedWrite) => string;
	rejectedWritesContext: unknown;
}

const REJECTED_WRITES_MODULE = "./" + "rejected-writes.js";

const MARKER_UID_A = "MARKER_UID_A_HU1550";
const MARKER_UID_B = "MARKER_UID_B_HU1550";
const MARKER_EVENT_ID = "MARKER_EVENT_ID_HU1550";
const MARKER_TITLE = "MARKER_TITLE_HU1550";
const MARKER_DESC = "MARKER_DESC_HU1550";
const MARKER_LOC = "MARKER_LOC_HU1550";

const CONTEXT_TAG = /^[a-z][a-z0-9-]+$/;

function fakeStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	const storage: RejectedWritesStorage = {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			map.set(key, value);
		},
		removeItem: (key) => {
			map.delete(key);
		},
	};
	return { storage, map };
}

function samplePlan(overrides: Partial<PlanuEvent> = {}): PlanuEvent {
	return {
		title: MARKER_TITLE,
		description: MARKER_DESC,
		location: MARKER_LOC,
		startDate: new Date(2027, 4, 15, 19, 30),
		endDate: new Date(2027, 4, 15, 22, 0),
		allDay: false,
		isPublic: false,
		imageUrl: undefined,
		userId: MARKER_UID_A,
		memberIds: [MARKER_UID_A],
		roles: {},
		tags: ["musica"],
		...overrides,
	};
}

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		...samplePlan(),
		id: MARKER_EVENT_ID,
		createdAt: null,
		...overrides,
	};
}

describe("rejected writes tracking and recovery (HU-1550)", () => {
	test("reports a late-rejected write to subscribers, keeps what the person wrote, and reports to ErrorReporterPort without plan content", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const report = vi.fn<ErrorReporterPort["report"]>();
		const controller = createRejectedWrites({
			storage,
			errorReporter: { report },
			now: () => 1_700_000_000_000,
		});
		controller.setOwner(MARKER_UID_A);

		const onChange = vi.fn();
		controller.subscribe(onChange);

		const written = samplePlan();
		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: written,
		});
		const serverError = Object.assign(
			new Error(
				`Permission denied on events/${MARKER_EVENT_ID} for ${MARKER_TITLE}`,
			),
			{ code: "permission-denied" },
		);

		controller.recordRejected(pendingId, serverError);

		expect(onChange).toHaveBeenCalled();
		expect(controller.items).toHaveLength(1);
		expect(controller.items[0]).toMatchObject({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			errorCode: "permission-denied",
			values: {
				title: MARKER_TITLE,
				description: MARKER_DESC,
				location: MARKER_LOC,
			},
		});
		expect(report).toHaveBeenCalledTimes(1);
		const [reportedError, reportedContext] = report.mock.calls[0] ?? [];
		expect(reportedError).toBe(serverError);
		expect(reportedContext).toMatch(CONTEXT_TAG);
		expect(reportedContext).not.toContain(MARKER_TITLE);
		expect(reportedContext).not.toContain(MARKER_DESC);
		expect(reportedContext).not.toContain(MARKER_LOC);
		expect(reportedContext).not.toContain(MARKER_EVENT_ID);
		expect(reportedContext).not.toContain(MARKER_UID_A);
	});

	test("keeps queued offline writes across app reopen and reports them when server reconciliation shows they were rejected", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const firstSession = createRejectedWrites({ storage });
		firstSession.setOwner(MARKER_UID_A);

		const editedPlan = samplePlan({
			title: `${MARKER_TITLE}_EDITED`,
			description: `${MARKER_DESC}_EDITED`,
			location: `${MARKER_LOC}_EDITED`,
		});
		const createdPlan = samplePlan({
			title: `${MARKER_TITLE}_CREATED`,
			description: `${MARKER_DESC}_CREATED`,
		});
		firstSession.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: editedPlan,
		});
		firstSession.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "create",
			values: createdPlan,
		});

		// Simulate app close and reopen with a fresh controller reading the same storage.
		const report = vi.fn<ErrorReporterPort["report"]>();
		const reopened = createRejectedWrites({
			storage,
			errorReporter: { report },
		});
		reopened.setOwner(MARKER_UID_A);
		const onChange = vi.fn();
		reopened.subscribe(onChange);

		// Server still has the old version of the edited event and no created event.
		reopened.reconcileAfterReopen(MARKER_UID_A, [
			storedEvent({
				id: MARKER_EVENT_ID,
				title: "Old server title",
				description: "Old server description",
			}),
		]);

		expect(onChange).toHaveBeenCalled();
		expect(reopened.items).toHaveLength(2);
		const titles = reopened.items.map((item) => item.values.title);
		expect(titles).toContain(`${MARKER_TITLE}_EDITED`);
		expect(titles).toContain(`${MARKER_TITLE}_CREATED`);
		const recoveredEdit = reopened.items.find(
			(item) => item.editingId === MARKER_EVENT_ID,
		);
		expect(recoveredEdit?.values.description).toBe(`${MARKER_DESC}_EDITED`);
		expect(recoveredEdit?.values.location).toBe(`${MARKER_LOC}_EDITED`);
		expect(recoveredEdit?.values.startDate).toEqual(editedPlan.startDate);
		expect(report).toHaveBeenCalled();
	});

	test("clears a queued offline write after app reopen without reporting when the server confirmed it", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const firstSession = createRejectedWrites({ storage });
		firstSession.setOwner(MARKER_UID_A);
		const editedPlan = samplePlan();
		firstSession.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: editedPlan,
		});

		const report = vi.fn<ErrorReporterPort["report"]>();
		const reopened = createRejectedWrites({
			storage,
			errorReporter: { report },
		});
		reopened.setOwner(MARKER_UID_A);

		reopened.reconcileAfterReopen(MARKER_UID_A, [
			storedEvent({
				id: MARKER_EVENT_ID,
				title: editedPlan.title,
				description: editedPlan.description,
				location: editedPlan.location,
				startDate: editedPlan.startDate,
				endDate: editedPlan.endDate,
			}),
		]);

		expect(reopened.items).toEqual([]);
		expect(report).not.toHaveBeenCalled();
	});

	test("retries a rejected write with what the person wrote and removes it on success", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const retrySave = vi.fn<(entry: RejectedWrite) => Promise<void>>(
			async () => {},
		);
		const controller = createRejectedWrites({ storage, retrySave });
		controller.setOwner(MARKER_UID_A);

		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: samplePlan(),
		});
		controller.recordRejected(pendingId, new Error("permission-denied"));
		const entry = controller.items[0];
		expect(entry).toBeDefined();

		const succeeded = await controller.retry(entry?.id ?? "");

		expect(succeeded).toBe(true);
		expect(retrySave).toHaveBeenCalledTimes(1);
		expect(retrySave.mock.calls[0]?.[0]?.values).toMatchObject({
			title: MARKER_TITLE,
			description: MARKER_DESC,
			location: MARKER_LOC,
		});
		expect(controller.items).toEqual([]);

		// Reopening after a successful retry does not resurrect it.
		const reopened = createRejectedWrites({ storage });
		reopened.setOwner(MARKER_UID_A);
		expect(reopened.items).toEqual([]);
	});

	test("keeps what the person wrote when retrying fails so it can be retried again or copied", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const retrySave = vi.fn<(entry: RejectedWrite) => Promise<void>>(
			async () => {
				throw new Error("still-rejected");
			},
		);
		const controller = createRejectedWrites({ storage, retrySave });
		controller.setOwner(MARKER_UID_A);

		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "create",
			values: samplePlan(),
		});
		controller.recordRejected(pendingId, new Error("permission-denied"));
		const entry = controller.items[0];
		expect(entry).toBeDefined();

		const succeeded = await controller.retry(entry?.id ?? "");

		expect(succeeded).toBe(false);
		expect(controller.items).toHaveLength(1);
		expect(controller.items[0]?.values.title).toBe(MARKER_TITLE);
		expect(controller.items[0]?.values.description).toBe(MARKER_DESC);
	});

	test("formats what the person wrote for copying without discarding the entry", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("formatRejectedWriteText");
		const { createRejectedWrites, formatRejectedWriteText } =
			mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const controller = createRejectedWrites({ storage });
		controller.setOwner(MARKER_UID_A);

		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: samplePlan(),
		});
		controller.recordRejected(pendingId, new Error("permission-denied"));
		const entry = controller.items[0];
		expect(entry).toBeDefined();

		const copiedText = formatRejectedWriteText(entry as RejectedWrite);

		expect(copiedText).toContain(MARKER_TITLE);
		expect(copiedText).toContain(MARKER_DESC);
		expect(copiedText).toContain(MARKER_LOC);
		expect(controller.items).toHaveLength(1);
	});

	test("discards a rejected write permanently so it does not reappear after reopening", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const controller = createRejectedWrites({ storage });
		controller.setOwner(MARKER_UID_A);

		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: samplePlan(),
		});
		controller.recordRejected(pendingId, new Error("permission-denied"));
		const entry = controller.items[0];
		expect(entry).toBeDefined();

		controller.discard(entry?.id ?? "");

		expect(controller.items).toEqual([]);

		const reopened = createRejectedWrites({ storage });
		reopened.setOwner(MARKER_UID_A);
		expect(reopened.items).toEqual([]);
	});

	test("isolates accounts: changing user or signing out never exposes what another account wrote", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const { storage } = fakeStorage();
		const controller = createRejectedWrites({ storage });
		controller.setOwner(MARKER_UID_A);

		const rejectedPendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: samplePlan({ title: `${MARKER_TITLE}_USER_A` }),
		});
		controller.recordRejected(rejectedPendingId, new Error("denied"));
		controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "create",
			values: samplePlan({ title: `${MARKER_TITLE}_PENDING_A` }),
		});
		expect(controller.items).toHaveLength(1);

		// Signing out hides everything.
		controller.setOwner(null);
		expect(controller.items).toEqual([]);

		// Another account signing in sees nothing from account A, even after reopen and reconciliation.
		const nextSession = createRejectedWrites({ storage });
		nextSession.setOwner(MARKER_UID_B);
		nextSession.reconcileAfterReopen(MARKER_UID_B, []);
		expect(nextSession.items).toEqual([]);
	});

	test("degrades cleanly when storage throws SecurityError or QuotaExceededError", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("createRejectedWrites");
		const { createRejectedWrites } = mod as RejectedWritesModule;

		const failingStorage: RejectedWritesStorage = {
			getItem: () => {
				throw new DOMException("blocked", "SecurityError");
			},
			setItem: () => {
				throw new DOMException("full", "QuotaExceededError");
			},
			removeItem: () => {
				throw new DOMException("blocked", "SecurityError");
			},
		};

		const controller = createRejectedWrites({ storage: failingStorage });
		controller.setOwner(MARKER_UID_A);
		const pendingId = controller.trackPending({
			ownerUid: MARKER_UID_A,
			operation: "update",
			editingId: MARKER_EVENT_ID,
			values: samplePlan(),
		});
		controller.recordRejected(pendingId, new Error("permission-denied"));

		expect(controller.items).toHaveLength(1);
		expect(controller.items[0]?.values.title).toBe(MARKER_TITLE);
	});
});
