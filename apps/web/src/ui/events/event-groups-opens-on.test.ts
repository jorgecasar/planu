import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import type { HomeSections } from "../../domain/home-sections.js";
import "./event-groups.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventGroups } from "./event-groups.js";

const event = (title: string): StoredEvent => ({
	id: title,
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
	isPublic: false,
	tags: [],
	createdAt: null,
});

const groups = (
	overrides: Partial<HomeSections<StoredEvent>> = {},
): HomeSections<StoredEvent> => ({
	byMonth: [],
	anytime: [],
	undated: [],
	past: [],
	...overrides,
});

async function mount(
	setup: (el: PlanuEventGroups) => void,
): Promise<PlanuEventGroups> {
	const el = document.createElement("planu-event-groups") as PlanuEventGroups;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const cards = (el: PlanuEventGroups) =>
	el.shadowRoot?.querySelectorAll("planu-event-card") ?? [];

test("un plan que aún no ha abierto dice cuándo abre en vez de los días que quedan", async () => {
	const opensOn = new Date(2026, 11, 25);
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			anytime: [
				{
					event: event("Circo"),
					daysLeft: 11,
					opensOn,
				} as unknown as HomeSections<StoredEvent>["anytime"][number],
			],
		});
	});

	const note = (cards(el)[0] as PlanuEventCard).note ?? "";
	const expectedDate = new Intl.DateTimeFormat("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
	}).format(opensOn);
	expect(note).toBe(`Opens on ${expectedDate}`);
	el.remove();
});
