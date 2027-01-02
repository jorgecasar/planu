import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: new Date(2026, 5, 12),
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

async function mount(
	stored: StoredEvent,
	compact = false,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	document.body.replaceChildren();
});

test("ni en modo destacado ni en compacto carga ni renderiza descripción o planu-markdown", async () => {
	const featured = await mount(
		makeEvent({
			description: "**MARKER_FEATURED** [enlace](https://example.com/tickets)",
		}),
		false,
	);
	const compact = await mount(
		makeEvent({ description: "**MARKER_COMPACT**" }),
		true,
	);
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(featured.shadowRoot?.querySelector(".description")).toBeNull();
	expect(featured.shadowRoot?.querySelector("planu-markdown")).toBeNull();
	expect(featured.shadowRoot?.textContent ?? "").not.toContain(
		"MARKER_FEATURED",
	);
	expect(compact.shadowRoot?.querySelector(".description")).toBeNull();
	expect(compact.shadowRoot?.querySelector("planu-markdown")).toBeNull();
	expect(customElements.get("planu-markdown")).toBeUndefined();
});
