import { afterEach, describe, expect, test } from "vitest";
import { eventSchema, type StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import "./event-page.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventPage } from "./event-page.js";

const MARKER_UID = "MARKER_UPDATED_BY_HIDDEN_HU1356";

const mounted: HTMLElement[] = [];

afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

function parseStoredEvent(): StoredEvent & { updatedBy?: string } {
	const parsed = eventSchema().parse({
		title: "Concierto de verano",
		description: "Plan al aire libre",
		location: "Parque",
		startDate: new Date(2026, 6, 4),
		endDate: new Date(2026, 6, 4),
		imageUrl: "",
		userId: "owner-1",
		memberIds: ["owner-1", "editor-1"],
		roles: { "editor-1": "editor" },
		allDay: true,
		isPublic: false,
		tags: ["musica"],
		createdAt: null,
		updatedBy: MARKER_UID,
	});
	return { ...parsed, id: "e1" } as StoredEvent & { updatedBy?: string };
}

describe("updatedBy is not shown anywhere in the interface (HU-1356)", () => {
	test("event-card does not render updatedBy", async () => {
		const stored = parseStoredEvent();
		expect(stored.updatedBy).toBe(MARKER_UID);

		const card = document.createElement("planu-event-card") as PlanuEventCard;
		card.event = stored;
		(card as unknown as { user: unknown }).user = { uid: "owner-1" };
		document.body.append(card);
		mounted.push(card);
		await card.updateComplete;

		expect(card.shadowRoot?.textContent ?? "").not.toContain(MARKER_UID);
	});

	test("event-page does not render updatedBy", async () => {
		const stored = parseStoredEvent();
		expect(stored.updatedBy).toBe(MARKER_UID);

		const page = document.createElement("planu-event-page") as PlanuEventPage;
		page.event = stored;
		(page as unknown as { user: unknown }).user = { uid: "owner-1" };
		document.body.append(page);
		mounted.push(page);
		await page.updateComplete;

		expect(page.shadowRoot?.textContent ?? "").not.toContain(MARKER_UID);
	});
});
