import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-1141: neither phone nor desktop cards render Edit (neither standalone
// button, native button, nor «⋯» menu); clicking the card opens the event page.

const { innerWidth, innerHeight } = window;

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(innerWidth, innerHeight);
});

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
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

async function mount(
	stored: StoredEvent,
	uid: string,
	compact: boolean,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const text = (node: Element | null | undefined): string =>
	node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** Any Edit action rendered inside the card, including native `<button>`. */
function anyEditAction(el: PlanuEventCard): Element | null {
	return (
		[
			...(el.shadowRoot?.querySelectorAll(
				'button, wa-button, wa-dropdown-item, [role="button"], [role="menuitem"]',
			) ?? []),
		].find(
			(node) =>
				!node.hasAttribute("data-info-url") &&
				(/\b(edit|editar)\b/i.test(text(node)) ||
					/\b(edit|editar)\b/i.test(node.getAttribute("aria-label") ?? "") ||
					node.getAttribute("value") === "edit"),
		) ?? null
	);
}

test("en un teléfono, la tarjeta no muestra botón ni menú Editar y abre la página del evento", async () => {
	await page.viewport(390, 844);
	const el = await mount(event(), "u1", true);
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);

	expect(anyEditAction(el)).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
	expect(el.shadowRoot?.querySelectorAll("button").length ?? 0).toBe(0);

	el.shadowRoot?.querySelector<HTMLElement>("a.open")?.click();
	expect(navigations).toEqual([{ path: "/app/events/e1" }]);
	el.remove();
});

test("en escritorio, ni la tarjeta compacta ni la completa muestran botón ni menú Editar", async () => {
	await page.viewport(1280, 800);

	for (const compact of [true, false]) {
		const el = await mount(event(), "u1", compact);
		expect(anyEditAction(el)).toBeNull();
		expect(el.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
		expect(el.shadowRoot?.querySelectorAll("button").length ?? 0).toBe(0);
		el.remove();
	}
});
