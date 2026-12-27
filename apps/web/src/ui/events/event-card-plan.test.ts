import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

/** A window event of several days with one concrete plan inside it. */
const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Circo de invierno",
	description: "",
	location: "",
	startDate: new Date(2026, 6, 7),
	endDate: new Date(2026, 6, 10),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	kind: "window",
	plannedAt: new Date(2026, 6, 8, 18, 30),
	...overrides,
});

afterEach(() => {
	document.body.replaceChildren();
});

async function mount(
	stored: StoredEvent,
	compact = false,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.event = stored;
	el.compact = compact;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const planOf = (el: PlanuEventCard) =>
	el.shadowRoot?.querySelector<HTMLElement>("[data-plan]") ?? null;

const textOf = (node: Element | null | undefined) =>
	node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** The texts of every line of the card, to find the one with the whole period. */
const linesOf = (el: PlanuEventCard) =>
	[...(el.shadowRoot?.querySelectorAll("span") ?? [])].map(textOf);

test("la tarjeta muestra el día y la hora del plan aparte del periodo", async () => {
	const el = await mount(event());

	const plan = planOf(el);
	expect(plan?.checkVisibility()).toBe(true);
	expect(textOf(plan)).toMatch(/Jul 8|8 Jul/);
	expect(textOf(plan)).toMatch(/6:30\sPM/);
	expect(textOf(plan)).not.toMatch(/Jul (7|10)/);
	expect(linesOf(el)).toContain("Jul 7, 2026 – Jul 10, 2026");
});

test("la tarjeta compacta muestra el plan aparte del periodo", async () => {
	const el = await mount(event(), true);

	const plan = planOf(el);
	expect(plan?.checkVisibility()).toBe(true);
	expect(textOf(plan)).toMatch(/Jul 8|8 Jul/);
	expect(textOf(plan)).toMatch(/6:30\sPM/);
	expect(textOf(plan)).not.toMatch(/Jul (7|10)/);
	expect(linesOf(el)).toContain("Jul 7, 2026 – Jul 10, 2026");
});

test("la tarjeta trata un evento sin kind como window y muestra su plan", async () => {
	const el = await mount(event({ kind: undefined }));

	expect(textOf(planOf(el))).toMatch(/6:30\sPM/);
});

test("la tarjeta sólo muestra plan en un evento window que lo tiene", async () => {
	const planned = await mount(event());
	const unplanned = await mount(event({ plannedAt: null }));
	const multiDay = await mount(event({ kind: "multiDay" }));

	expect(planOf(planned)).not.toBeNull();
	expect(planOf(unplanned)).toBeNull();
	expect(planOf(multiDay)).toBeNull();
});
