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
});
