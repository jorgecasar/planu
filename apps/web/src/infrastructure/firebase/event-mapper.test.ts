import type { Timestamp } from "firebase/firestore";
import { describe, expect, test, vi } from "vitest";

// Same pattern as `event-repository.test.ts`: a real class stands in for
// `Timestamp` so `instanceof` inside `toStoredEvent()` behaves like the
// SDK's, without pulling in an emulator. The real constructor takes seconds
// and nanoseconds, not a `Date`, which `fakeTimestamp()` below papers over
// for fixtures.
class FakeTimestamp {
	readonly #date: Date;
	constructor(date: Date) {
		this.#date = date;
	}
	toDate(): Date {
		return this.#date;
	}
}

vi.mock("firebase/firestore", () => ({ Timestamp: FakeTimestamp }));

const { toStoredEvent } = await import("./event-mapper.js");

const fakeTimestamp = (date: Date): Timestamp =>
	new FakeTimestamp(date) as unknown as Timestamp;

const BASE_DOCUMENT = {
	id: "event-1",
	title: "Cena",
	description: "",
	location: "",
	imageUrl: "",
	userId: "owner-1",
	memberIds: ["owner-1"],
	roles: {},
	startDate: null,
	endDate: null,
	createdAt: null,
	tags: [],
	allDay: true,
};

describe("toStoredEvent", () => {
	test("lee el enlace de más información", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			infoUrl: "https://example.com/info",
		});

		expect(event?.infoUrl).toBe("https://example.com/info");
	});

	test("traduce un documento válido, con su id", () => {
		const event = toStoredEvent(BASE_DOCUMENT);

		expect(event).toMatchObject({ id: "event-1", title: "Cena" });
	});

	test("convierte Timestamp a Date en startDate y endDate", () => {
		const start = new Date(2026, 6, 4, 19, 30);
		const end = new Date(2026, 6, 4, 23, 0);

		const event = toStoredEvent({
			...BASE_DOCUMENT,
			startDate: fakeTimestamp(start),
			endDate: fakeTimestamp(end),
		});

		expect(event?.startDate).toEqual(start);
		expect(event?.endDate).toEqual(end);
	});

	test("un valor que no es Timestamp se convierte en null, no lanza", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			startDate: "2026-07-04",
		});

		expect(event?.startDate).toBeNull();
	});

	test("un documento que no valida se descarta devolviendo null", () => {
		const event = toStoredEvent({ ...BASE_DOCUMENT, title: 42 });

		expect(event).toBeNull();
	});

	test("maps the reader role written by redeemShareLink as viewer so the event opens as reader", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			memberIds: ["owner-1", "editor-1", "guest-1"],
			roles: { "editor-1": "editor", "guest-1": "reader" },
		});

		expect(event).not.toBeNull();
		expect(event?.roles).toEqual({
			"editor-1": "editor",
			"guest-1": "viewer",
		});
	});

	test("un evento sin el campo allDay (anterior a la funcionalidad) se trata como de día completo", () => {
		const { allDay: _allDay, ...withoutAllDay } = BASE_DOCUMENT;
		const event = toStoredEvent(withoutAllDay);

		expect(event?.allDay).toBe(true);
	});

	test("lee isPublic: true del documento", () => {
		const event = toStoredEvent({ ...BASE_DOCUMENT, isPublic: true });

		expect(event?.isPublic).toBe(true);
	});

	test("un evento sin el campo isPublic se trata como privado (false)", () => {
		const event = toStoredEvent(BASE_DOCUMENT);

		expect(event?.isPublic).toBe(false);
	});

	test.each(["multiDay", "window"] as const)(
		"lee kind %j del documento",
		(kind) => {
			const event = toStoredEvent({ ...BASE_DOCUMENT, kind });

			expect(event).not.toBeNull();
			expect(event?.kind).toBe(kind);
		},
	);

	test("no inventa kind cuando falta en el documento, aunque abarque varios días", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			startDate: fakeTimestamp(new Date(2026, 6, 7)),
			endDate: fakeTimestamp(new Date(2026, 6, 10)),
		});

		expect(event).not.toBeNull();
		expect(event?.kind).toBeUndefined();
	});

	test("convierte Timestamp a Date en plannedAt y lee plannedDurationMin", () => {
		const planned = new Date(2026, 6, 8, 18, 30);
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			startDate: fakeTimestamp(new Date(2026, 6, 7)),
			endDate: fakeTimestamp(new Date(2026, 6, 10)),
			kind: "window",
			plannedAt: fakeTimestamp(planned),
			plannedDurationMin: 90,
		});

		expect(event).not.toBeNull();
		expect(event?.plannedAt).toEqual(planned);
		expect(event?.plannedDurationMin).toBe(90);
	});

	test("un plannedAt que no es Timestamp no lanza ni inventa una fecha, y plannedDurationMin ausente queda undefined", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			plannedAt: "2026-07-08",
		});

		expect(event).not.toBeNull();
		expect(event?.plannedAt ?? null).toBeNull();
		expect(event?.plannedDurationMin).toBeUndefined();
	});

	test("un kind o plannedDurationMin inválido descarta el documento devolviendo null", () => {
		expect(toStoredEvent({ ...BASE_DOCUMENT, kind: "single" })).toBeNull();
		expect(
			toStoredEvent({ ...BASE_DOCUMENT, plannedDurationMin: 5 }),
		).toBeNull();
	});

	// ── shifts and closedDays (HU-1042, ADR 0041) ────────────────────────────

	test("un documento sin shifts ni closedDays valida y los deja undefined", () => {
		const event = toStoredEvent(BASE_DOCUMENT) as {
			shifts?: unknown;
			closedDays?: unknown;
		} | null;

		expect(event).not.toBeNull();
		expect(event?.shifts).toBeUndefined();
		expect(event?.closedDays).toBeUndefined();
	});

	test("convierte Timestamp a Date en shifts y closedDays", () => {
		const start = new Date(2027, 0, 4);
		const end = new Date(2027, 0, 15);
		const weekendStart = new Date(2027, 0, 9);
		const weekendEnd = new Date(2027, 0, 10);
		const closedOne = new Date(2027, 0, 6);
		const closedTwo = new Date(2027, 0, 11);

		const event = toStoredEvent({
			...BASE_DOCUMENT,
			kind: "window",
			shifts: [
				{
					startDate: fakeTimestamp(start),
					endDate: fakeTimestamp(end),
					weekdays: [1, 3, 5],
					opens: "10:00",
					closes: "14:00",
				},
				{
					startDate: fakeTimestamp(weekendStart),
					endDate: fakeTimestamp(weekendEnd),
					weekdays: [0, 6],
					opens: "11:00",
					closes: "19:30",
				},
			],
			closedDays: [fakeTimestamp(closedOne), fakeTimestamp(closedTwo)],
		}) as { shifts?: unknown; closedDays?: unknown } | null;

		expect(event).not.toBeNull();
		expect(event?.shifts).toEqual([
			{
				startDate: start,
				endDate: end,
				weekdays: [1, 3, 5],
				opens: "10:00",
				closes: "14:00",
			},
			{
				startDate: weekendStart,
				endDate: weekendEnd,
				weekdays: [0, 6],
				opens: "11:00",
				closes: "19:30",
			},
		]);
		expect(event?.closedDays).toEqual([closedOne, closedTwo]);
	});

	test("shifts y closedDays vacíos no descartan el documento", () => {
		const event = toStoredEvent({
			...BASE_DOCUMENT,
			shifts: [],
			closedDays: [],
		}) as { shifts?: unknown; closedDays?: unknown } | null;

		expect(event).not.toBeNull();
		expect(event?.shifts).toEqual([]);
		expect(event?.closedDays).toEqual([]);
	});

	test.each([
		["shifts no es una lista", { shifts: "10:00-14:00" }],
		["shifts es null", { shifts: null }],
		["un turno es null", { shifts: [null] }],
		["un turno es una cadena", { shifts: ["corrupto"] }],
		[
			"startDate de un turno no es Timestamp",
			{
				shifts: [
					{
						startDate: "2027-01-04",
						endDate: fakeTimestamp(new Date(2027, 0, 15)),
						weekdays: [1],
						opens: "10:00",
						closes: "14:00",
					},
				],
			},
		],
		[
			"endDate de un turno no es Timestamp",
			{
				shifts: [
					{
						startDate: fakeTimestamp(new Date(2027, 0, 4)),
						endDate: 12345,
						weekdays: [1],
						opens: "10:00",
						closes: "14:00",
					},
				],
			},
		],
		[
			"un turno con endDate anterior a startDate",
			{
				shifts: [
					{
						startDate: fakeTimestamp(new Date(2027, 0, 15)),
						endDate: fakeTimestamp(new Date(2027, 0, 4)),
						weekdays: [1],
						opens: "10:00",
						closes: "14:00",
					},
				],
			},
		],
		[
			"un turno sin días de la semana",
			{
				shifts: [
					{
						startDate: fakeTimestamp(new Date(2027, 0, 4)),
						endDate: fakeTimestamp(new Date(2027, 0, 15)),
						weekdays: [],
						opens: "10:00",
						closes: "14:00",
					},
				],
			},
		],
		[
			"un turno con closes anterior a opens",
			{
				shifts: [
					{
						startDate: fakeTimestamp(new Date(2027, 0, 4)),
						endDate: fakeTimestamp(new Date(2027, 0, 15)),
						weekdays: [1],
						opens: "14:00",
						closes: "10:00",
					},
				],
			},
		],
		[
			"un turno válido junto a uno inválido",
			{
				shifts: [
					{
						startDate: fakeTimestamp(new Date(2027, 0, 4)),
						endDate: fakeTimestamp(new Date(2027, 0, 15)),
						weekdays: [1],
						opens: "10:00",
						closes: "14:00",
					},
					{
						startDate: fakeTimestamp(new Date(2027, 0, 4)),
						endDate: fakeTimestamp(new Date(2027, 0, 15)),
						weekdays: [7],
						opens: "10:00",
						closes: "14:00",
					},
				],
			},
		],
		[
			"más de 10 turnos",
			{
				shifts: Array.from({ length: 11 }, () => ({
					startDate: fakeTimestamp(new Date(2027, 0, 4)),
					endDate: fakeTimestamp(new Date(2027, 0, 15)),
					weekdays: [1],
					opens: "10:00",
					closes: "14:00",
				})),
			},
		],
		["closedDays no es una lista", { closedDays: "2027-01-06" }],
		["closedDays es null", { closedDays: null }],
		["closedDays con una cadena", { closedDays: ["2027-01-06"] }],
		["closedDays con un número", { closedDays: [42] }],
		["closedDays con null", { closedDays: [null] }],
		[
			"closedDays con un Timestamp válido y un elemento corrupto",
			{ closedDays: [fakeTimestamp(new Date(2027, 0, 6)), "2027-01-07"] },
		],
		[
			"más de 100 días cerrados",
			{
				closedDays: Array.from({ length: 101 }, (_, index) =>
					fakeTimestamp(new Date(2027, 0, 1 + index)),
				),
			},
		],
	])("descarta el documento sin lanzar cuando %s", (_label, extra) => {
		expect(toStoredEvent({ ...BASE_DOCUMENT, ...extra })).toBeNull();
	});

	test("reads a legacy document without updatedBy and preserves updatedBy when present (HU-1356)", () => {
		const legacy = toStoredEvent(BASE_DOCUMENT) as {
			updatedBy?: unknown;
		} | null;
		const withWriter = toStoredEvent({
			...BASE_DOCUMENT,
			updatedBy: "MARKER_MAPPER_WRITER_HU1356",
		}) as { updatedBy?: unknown } | null;

		expect(legacy).not.toBeNull();
		expect(legacy?.updatedBy).toBeUndefined();
		expect(withWriter).not.toBeNull();
		expect(withWriter?.updatedBy).toBe("MARKER_MAPPER_WRITER_HU1356");
	});
});
