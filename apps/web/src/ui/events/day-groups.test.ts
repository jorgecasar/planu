import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { groupByDay } from "./day-groups.js";

const event = (
	id: string,
	startDate: Date | null,
	endDate: Date | null = null,
): StoredEvent => ({
	id,
	title: id,
	description: "",
	location: "",
	startDate,
	endDate,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
});

test("groupByDay agrupa eventos consecutivos del mismo día y conserva el orden", () => {
	const events = [
		event("a", new Date(2026, 5, 12)),
		event("b", new Date(2026, 5, 12)),
		event("c", new Date(2026, 5, 13)),
	];

	const groups = groupByDay(events);

	expect(groups).toHaveLength(2);
	expect(groups[0]?.date?.getDate()).toBe(12);
	expect(groups[0]?.items.map((item) => item.event.id)).toEqual(["a", "b"]);
	expect(groups[1]?.date?.getDate()).toBe(13);
	expect(groups[1]?.items.map((item) => item.event.id)).toEqual(["c"]);
});

test("groupByDay usa la fecha de fin cuando no hay inicio y empareja notas", () => {
	const events = [
		event("solo-fin", null, new Date(2026, 5, 20)),
		event("con-inicio", new Date(2026, 5, 20)),
	];

	const groups = groupByDay(events, ["MARKER_NOTE_END", "MARKER_NOTE_START"]);

	expect(groups).toHaveLength(1);
	expect(groups[0]?.items).toEqual([
		{ event: events[0], note: "MARKER_NOTE_END" },
		{ event: events[1], note: "MARKER_NOTE_START" },
	]);
});

test("groupByDay deja cada evento sin fecha en su propio grupo", () => {
	const events = [
		event("a", null),
		event("b", null),
		event("c", new Date(2026, 5, 1)),
	];

	const groups = groupByDay(events);

	expect(groups.map((group) => group.date)).toEqual([
		null,
		null,
		new Date(2026, 5, 1),
	]);
	expect(groups.map((group) => group.items[0]?.event.id)).toEqual([
		"a",
		"b",
		"c",
	]);
});
