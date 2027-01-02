import { expect, test } from "vitest";
import { DEFAULT_DURATION_MS, effectiveEnd } from "./effective-end.js";
import type { PlanuEvent } from "./event.js";

const event = (overrides: Partial<PlanuEvent> = {}): PlanuEvent => ({
	title: "Concierto",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

test("an all-day event without end closes at the end of its day", () => {
	const end = effectiveEnd(
		event({ startDate: new Date(2026, 5, 15, 0, 0), allDay: true }),
	);
	expect(end).toEqual(new Date(2026, 5, 15, 23, 59, 59, 999));
});

test("a timed event without end lasts two hours", () => {
	const start = new Date(2026, 5, 15, 21, 0);
	const end = effectiveEnd(event({ startDate: start, allDay: false }));
	expect(DEFAULT_DURATION_MS).toBe(2 * 60 * 60 * 1000);
	expect(end).toEqual(new Date(2026, 5, 15, 23, 0));
});

test("a timed event without end can spill into the next day", () => {
	const end = effectiveEnd(
		event({ startDate: new Date(2026, 5, 15, 23, 0), allDay: false }),
	);
	expect(end).toEqual(new Date(2026, 5, 16, 1, 0));
});

test("a declared end is respected", () => {
	const end = new Date(2026, 5, 15, 22, 0);
	expect(
		effectiveEnd(
			event({
				startDate: new Date(2026, 5, 15, 20, 0),
				endDate: end,
				allDay: false,
			}),
		),
	).toEqual(end);
});

test("an event with no dates has no end", () => {
	expect(effectiveEnd(event())).toBeNull();
});
