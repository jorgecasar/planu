import { expect, test } from "vitest";
import type { PlanuEvent } from "./event.js";
import { homeSections } from "./home-sections.js";

const at = (month: number, date: number, hour = 12) =>
	new Date(2026, month - 1, date, hour);

const NOW = at(12, 20, 15);

const event = (title: string, overrides: Partial<PlanuEvent> = {}) =>
	({
		title,
		description: "",
		location: "",
		startDate: null,
		endDate: null,
		imageUrl: "",
		userId: "u1",
		memberIds: ["u1"],
		roles: {},
		allDay: true,
		tags: [],
		createdAt: null,
		...overrides,
	}) as PlanuEvent;

test("un periodo para ir cuando quieras que aún no abre dice cuándo abre; el día que abre ya cuenta como abierto", () => {
	const sections = homeSections(
		[
			event("Futuro", {
				kind: "window",
				startDate: at(12, 25),
				endDate: at(12, 31),
			}),
			event("AbreHoy", {
				kind: "window",
				startDate: at(12, 20, 10),
				endDate: at(12, 31),
			}),
		],
		{ now: NOW },
	);

	const futuro = sections.anytime.find(
		(item) => item.event.title === "Futuro",
	) as Record<string, unknown> | undefined;
	const abreHoy = sections.anytime.find(
		(item) => item.event.title === "AbreHoy",
	) as Record<string, unknown> | undefined;

	expect(futuro?.["opensOn"]).toEqual(at(12, 25));
	expect(abreHoy?.["opensOn"]).toBeUndefined();
	expect(abreHoy?.["daysLeft"]).toBe(11);
});
