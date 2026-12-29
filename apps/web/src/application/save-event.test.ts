import { expect, test, vi } from "vitest";
import type { PlanuEvent } from "../domain/event.js";
import type { AnalyticsPort } from "./ports/analytics.js";
import type { EventRepositoryPort } from "./ports/event-repository.js";
import { type SaveEventRequest, saveEvent } from "./save-event.js";

function fakeRepository() {
	return {
		create: vi.fn().mockResolvedValue({ id: "nuevo" }),
		update: vi.fn().mockResolvedValue(undefined),
		delete: vi.fn().mockResolvedValue(undefined),
		leave: vi.fn().mockResolvedValue(undefined),
	} satisfies EventRepositoryPort;
}

function fakeAnalytics() {
	return {
		trackSignUp: vi.fn(),
		trackFirstEventCreated: vi.fn(),
		trackShare: vi.fn(),
		trackAiUsed: vi.fn(),
	} satisfies AnalyticsPort;
}

const timed: PlanuEvent = {
	title: "Cena",
	startDate: new Date(2026, 6, 4, 19, 30),
	endDate: new Date(2026, 6, 4, 23),
	allDay: false,
	isPublic: false,
	memberIds: [],
	roles: {},
	tags: [],
};

const request = (overrides: Partial<SaveEventRequest> = {}) => ({
	values: timed,
	ownerUid: "abc",
	editingId: undefined,
	isFirstEvent: () => false,
	...overrides,
});

test("crear lo da de alta a nombre de quien crea y devuelve su id", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();

	await expect(saveEvent(repository, analytics, request())).resolves.toBe(
		"nuevo",
	);
	expect(repository.create).toHaveBeenCalledWith(timed, "abc");
	expect(repository.update).not.toHaveBeenCalled();
	expect(analytics.trackFirstEventCreated).not.toHaveBeenCalled();
});

test("el primer evento se anota una vez, aunque el listado lo desmienta antes de que acabe la escritura", async () => {
	// Latency compensation (GH-94): the listing already holds the new event —
	// so the flag reads false — before `create()` resolves.
	let first = true;
	const repository = fakeRepository();
	repository.create.mockImplementation(async () => {
		first = false;
		return { id: "nuevo" };
	});
	const analytics = fakeAnalytics();

	await saveEvent(
		repository,
		analytics,
		request({ isFirstEvent: () => first }),
	);

	expect(analytics.trackFirstEventCreated).toHaveBeenCalledOnce();
});

test("editar sólo actualiza el contenido, y nunca cuenta como primer evento", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();

	await expect(
		saveEvent(
			repository,
			analytics,
			request({ editingId: "e1", isFirstEvent: () => true }),
		),
	).resolves.toBeUndefined();

	expect(repository.update).toHaveBeenCalledWith("e1", timed);
	expect(repository.create).not.toHaveBeenCalled();
	expect(analytics.trackFirstEventCreated).not.toHaveBeenCalled();
});

test("si la escritura falla, lo propaga y no anota nada", async () => {
	const repository = fakeRepository();
	repository.create.mockRejectedValue(new Error("permission-denied"));
	const analytics = fakeAnalytics();

	await expect(
		saveEvent(repository, analytics, request({ isFirstEvent: () => true })),
	).rejects.toThrow("permission-denied");
	expect(analytics.trackFirstEventCreated).not.toHaveBeenCalled();
});

test("un evento de día completo se guarda a medianoche local, al crear y al editar; uno con hora, tal cual", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();

	await saveEvent(
		repository,
		analytics,
		request({ values: { ...timed, allDay: true, endDate: null } }),
	);
	await saveEvent(repository, analytics, request());

	expect(repository.create.mock.calls[0]?.[0]).toMatchObject({
		startDate: new Date(2026, 6, 4),
		endDate: null,
	});
	expect(repository.create.mock.calls[1]?.[0]).toBe(timed);

	// Editing goes through the same normalisation.
	const edit = { values: { ...timed, allDay: true }, editingId: "e1" };
	await saveEvent(repository, analytics, request(edit));
	expect(repository.update).toHaveBeenCalledWith(
		"e1",
		expect.objectContaining({ startDate: new Date(2026, 6, 4) }),
	);
});

// ── kind, plannedAt, plannedDurationMin (HU-922) ─────────────────────────────

test("en un evento multiDay de varios días se conserva kind y se limpia el plan al crear y al editar", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const multiDayWithPlan: PlanuEvent = {
		...timed,
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		allDay: true,
		kind: "multiDay",
		plannedAt: new Date(2026, 6, 8, 18, 0),
		plannedDurationMin: 90,
	};

	await saveEvent(repository, analytics, request({ values: multiDayWithPlan }));
	const created = repository.create.mock.calls[0]?.[0] as PlanuEvent;
	expect(created.kind).toBe("multiDay");
	expect(created.plannedAt).toBeUndefined();
	expect(created.plannedDurationMin).toBeUndefined();

	await saveEvent(
		repository,
		analytics,
		request({ values: multiDayWithPlan, editingId: "e1" }),
	);
	const updated = repository.update.mock.calls[0]?.[1] as PlanuEvent;
	expect(updated.kind).toBe("multiDay");
	expect(updated.plannedAt).toBeUndefined();
	expect(updated.plannedDurationMin).toBeUndefined();
});

test("en un evento window de varios días se conservan kind, plannedAt y plannedDurationMin sin recortar la hora del plan", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const plannedAt = new Date(2026, 6, 8, 18, 30);
	const windowWithPlan: PlanuEvent = {
		...timed,
		startDate: new Date(2026, 6, 7, 10, 0),
		endDate: new Date(2026, 6, 10, 22, 0),
		allDay: true,
		kind: "window",
		plannedAt,
		plannedDurationMin: 90,
	};

	await saveEvent(repository, analytics, request({ values: windowWithPlan }));
	const created = repository.create.mock.calls[0]?.[0] as PlanuEvent;
	expect(created.startDate).toEqual(new Date(2026, 6, 7));
	expect(created.endDate).toEqual(new Date(2026, 6, 10));
	expect(created.kind).toBe("window");
	expect(created.plannedAt).toEqual(plannedAt);
	expect(created.plannedDurationMin).toBe(90);

	await saveEvent(
		repository,
		analytics,
		request({ values: windowWithPlan, editingId: "e1" }),
	);
	const updated = repository.update.mock.calls[0]?.[1] as PlanuEvent;
	expect(updated.kind).toBe("window");
	expect(updated.plannedAt).toEqual(plannedAt);
	expect(updated.plannedDurationMin).toBe(90);
});

test("en un evento de varios días sin kind se conserva el plan y no se inventa kind", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const plannedAt = new Date(2026, 6, 8, 18, 0);
	const legacyWindow: PlanuEvent = {
		...timed,
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		allDay: true,
		plannedAt,
		plannedDurationMin: 60,
	};

	await saveEvent(repository, analytics, request({ values: legacyWindow }));
	const created = repository.create.mock.calls[0]?.[0] as PlanuEvent;
	expect(created.kind).toBeUndefined();
	expect(created.plannedAt).toEqual(plannedAt);
	expect(created.plannedDurationMin).toBe(60);
});

test.each([
	{
		label: "un solo día con hora",
		startDate: new Date(2026, 6, 7, 9, 0),
		endDate: new Date(2026, 6, 7, 12, 0),
		allDay: false,
	},
	{
		label: "un solo día completo",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 7),
		allDay: true,
	},
	{
		label: "sin fechas",
		startDate: null,
		endDate: null,
		allDay: true,
	},
	{
		label: "solo endDate",
		startDate: null,
		endDate: new Date(2026, 6, 10),
		allDay: true,
	},
])(
	"si el evento no abarca varios días ($label) se limpian kind y plan al crear y al editar",
	async ({ startDate, endDate, allDay }) => {
		const repository = fakeRepository();
		const analytics = fakeAnalytics();
		const values: PlanuEvent = {
			...timed,
			startDate,
			endDate,
			allDay,
			kind: "window",
			plannedAt: new Date(2026, 6, 7, 18, 0),
			plannedDurationMin: 120,
		};

		await saveEvent(repository, analytics, request({ values }));
		const created = repository.create.mock.calls[0]?.[0] as PlanuEvent;
		expect(created.kind).toBeUndefined();
		expect(created.plannedAt).toBeUndefined();
		expect(created.plannedDurationMin).toBeUndefined();

		await saveEvent(
			repository,
			analytics,
			request({ values: { ...values, kind: "multiDay" }, editingId: "e1" }),
		);
		const updated = repository.update.mock.calls[0]?.[1] as PlanuEvent;
		expect(updated.kind).toBeUndefined();
		expect(updated.plannedAt).toBeUndefined();
		expect(updated.plannedDurationMin).toBeUndefined();
	},
);

// ── shifts and closedDays (HU-1042, ADR 0041) ───────────────────────────────

const SAMPLE_SHIFT = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 0, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

const CLOSED_DAY = new Date(2027, 0, 6);

type EventWithHours = PlanuEvent & {
	shifts?: Array<typeof SAMPLE_SHIFT>;
	closedDays?: Date[];
};

test("en un evento window o sin kind se conservan shifts y closedDays al crear y al editar", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const windowWithHours: PlanuEvent = {
		...timed,
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		kind: "window",
		shifts: [SAMPLE_SHIFT],
		closedDays: [CLOSED_DAY],
	} as EventWithHours;

	await saveEvent(repository, analytics, request({ values: windowWithHours }));
	const created = repository.create.mock.calls[0]?.[0] as EventWithHours;
	expect(created.shifts).toEqual([SAMPLE_SHIFT]);
	expect(created.closedDays).toEqual([CLOSED_DAY]);

	await saveEvent(
		repository,
		analytics,
		request({ values: windowWithHours, editingId: "e1" }),
	);
	const updated = repository.update.mock.calls[0]?.[1] as EventWithHours;
	expect(updated.shifts).toEqual([SAMPLE_SHIFT]);
	expect(updated.closedDays).toEqual([CLOSED_DAY]);

	const noKindWithHours: PlanuEvent = {
		...timed,
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		shifts: [SAMPLE_SHIFT],
		closedDays: [CLOSED_DAY],
	} as EventWithHours;
	await saveEvent(repository, analytics, request({ values: noKindWithHours }));
	const createdNoKind = repository.create.mock.calls[1]?.[0] as EventWithHours;
	expect(createdNoKind.shifts).toEqual([SAMPLE_SHIFT]);
	expect(createdNoKind.closedDays).toEqual([CLOSED_DAY]);
});

test("en un evento multiDay se limpian shifts y closedDays al crear y al editar (ADR 0041)", async () => {
	const repository = fakeRepository();
	const analytics = fakeAnalytics();
	const multiDayWithHours: PlanuEvent = {
		...timed,
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		kind: "multiDay",
		shifts: [SAMPLE_SHIFT],
		closedDays: [CLOSED_DAY],
	} as EventWithHours;

	await saveEvent(
		repository,
		analytics,
		request({ values: multiDayWithHours }),
	);
	const created = repository.create.mock.calls[0]?.[0] as EventWithHours;
	expect(created.kind).toBe("multiDay");
	expect(created.shifts).toBeUndefined();
	expect(created.closedDays).toBeUndefined();

	await saveEvent(
		repository,
		analytics,
		request({ values: multiDayWithHours, editingId: "e1" }),
	);
	const updated = repository.update.mock.calls[0]?.[1] as EventWithHours;
	expect(updated.kind).toBe("multiDay");
	expect(updated.shifts).toBeUndefined();
	expect(updated.closedDays).toBeUndefined();
});
