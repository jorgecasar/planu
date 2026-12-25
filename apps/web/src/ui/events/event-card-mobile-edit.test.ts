import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-800 moved Edit into the card menu on phones; HU-969 extends that to every
// viewport width and to full cards as well, leaving no standalone Edit button.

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

/** The card reads the session from a context; the test sets it by hand. */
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

const isVisible = (node: Element): boolean => {
	const box = node.getBoundingClientRect();
	return box.width > 0 && box.height > 0;
};

/** «Editar» as an item of the «⋯» menu, if the menu has one. */
function editInMenu(el: PlanuEventCard): HTMLElement | null {
	return (
		[
			...(el.shadowRoot?.querySelectorAll<HTMLElement>(
				"wa-dropdown wa-dropdown-item",
			) ?? []),
		].find((item) => text(item) === "Edit") ?? null
	);
}

/** «Editar» as its own button in the card's actions row, if there is one. */
function ownEditButton(el: PlanuEventCard): HTMLElement | null {
	return (
		[
			...(el.shadowRoot?.querySelectorAll<HTMLElement>(".actions wa-button") ??
				[]),
		].find((button) => /^Edit\b/.test(text(button))) ?? null
	);
}

/** The «⋯» trigger: the one the menu is anchored to. */
function moreTrigger(el: PlanuEventCard): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>('wa-dropdown [slot="trigger"]') ??
		null
	);
}

/**
 * Where the Edit action sits. Returns a value, never asserts: the tests
 * decide what each placement means.
 *   column  – a visible button stacked on the same x as «⋯»
 *   beside  – a visible button on the same row as «⋯», side by side
 *   menu    – an item of the «⋯» menu, with no visible button of its own
 *   hidden  – a button that is in the DOM but takes no room on screen
 *   none    – no Edit action at all
 */
function placementOf(
	el: PlanuEventCard,
): "column" | "beside" | "menu" | "hidden" | "none" {
	const button = ownEditButton(el);
	const more = moreTrigger(el);
	if (button && isVisible(button)) {
		if (!more) return "beside";
		const a = button.getBoundingClientRect();
		const b = more.getBoundingClientRect();
		const sameX = Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)) <= 1;
		const stacked = a.bottom <= b.top + 1 || a.top >= b.bottom - 1;
		return sameX && stacked ? "column" : "beside";
	}
	if (editInMenu(el)) return "menu";
	if (button) return "hidden";
	return "none";
}

// ── Phone: the list's compact card ───────────────────────────────────────────

test("en un teléfono, «Editar» va en el menú «⋯» o en su columna, no junto a él", async () => {
	await page.viewport(390, 844);
	const el = await mount(event(), "u1", true);

	expect(["menu", "column"]).toContain(placementOf(el));
	el.remove();
});

test("en un teléfono, la acción que se ve como «Editar» abre la edición de ese evento", async () => {
	await page.viewport(390, 844);
	const stored = event();
	const el = await mount(stored, "u1", true);
	const edits: unknown[] = [];
	el.addEventListener("planu-edit-event", (e) =>
		edits.push((e as CustomEvent).detail),
	);

	expect(["menu", "column"]).toContain(placementOf(el));
	const item = editInMenu(el);
	expect(text(item ?? ownEditButton(el))).toMatch(/^Edit/);

	if (item) {
		// Picked the way `wa-dropdown` reports it, as in event-card.test.ts.
		el.shadowRoot
			?.querySelector("wa-dropdown")
			?.dispatchEvent(
				new CustomEvent("wa-select", { detail: { item }, bubbles: true }),
			);
	} else {
		ownEditButton(el)?.click();
	}
	await el.updateComplete;

	expect(edits).toHaveLength(1);
	expect(edits[0]).toEqual(stored);
	el.remove();
});

test("en un teléfono, un visor no ve «Editar» ni en el menú ni como botón", async () => {
	await page.viewport(390, 844);
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
		true,
	);

	expect(placementOf(el)).toBe("none");
	expect(editInMenu(el)).toBeNull();
	el.remove();
});

// ── Desktop: Edit also lives in the «⋯» menu (HU-969), keyboard ready ────────

test("en escritorio, «Editar» va en el menú «⋯», sin botón propio", async () => {
	await page.viewport(1280, 800);
	const el = await mount(event(), "u1", true);

	expect(placementOf(el)).toBe("menu");
	expect(ownEditButton(el)).toBeNull();
	expect(editInMenu(el)).not.toBeNull();
	el.remove();
});

test("en escritorio, la tarjeta completa también lleva «Editar» en el menú «⋯»", async () => {
	await page.viewport(1280, 800);
	const el = await mount(event(), "u1", false);

	expect(placementOf(el)).toBe("menu");
	expect(ownEditButton(el)).toBeNull();
	expect(editInMenu(el)).not.toBeNull();
	el.remove();
});

test("en escritorio, el menú con «Editar» es enfocable por teclado y se llama como su evento", async () => {
	await page.viewport(1280, 800);
	const el = await mount(event(), "u1", false);
	const trigger = moreTrigger(el);

	expect(ownEditButton(el)).toBeNull();
	expect(editInMenu(el)).not.toBeNull();
	expect(trigger).not.toBeNull();
	expect(trigger?.getAttribute("tabindex")).not.toBe("-1");
	expect(text(trigger)).toBe("More actions for “Concierto de verano”");
	await (trigger as HTMLElement & { updateComplete: Promise<unknown> })
		?.updateComplete;
	const inner = (trigger as HTMLElement).shadowRoot?.querySelector("button");
	expect(inner).not.toBeNull();
	expect(inner?.disabled).toBe(false);
	el.remove();
});
