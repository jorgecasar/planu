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

const december = (...events: StoredEvent[]) => [
	{ month: new Date(2026, 11), events },
];

async function mount(
	setup: (el: PlanuEventGroups) => void,
): Promise<PlanuEventGroups> {
	const el = document.createElement("planu-event-groups") as PlanuEventGroups;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const details = (el: PlanuEventGroups) =>
	el.shadowRoot?.querySelector("wa-details") as
		| (HTMLElement & { open: boolean })
		| null;

const cards = (el: PlanuEventGroups) =>
	el.shadowRoot?.querySelectorAll("planu-event-card") ?? [];

/**
 * The headings that **actually** reach the accessibility tree.
 *
 * `querySelectorAll("h2")` finds them even if they're `aria-hidden`, and
 * with that a mutant that removed them from the tree left the test
 * green. It's the same sin as `textContent`: finding a node doesn't
 * prove it gets announced.
 */
const headings = (el: PlanuEventGroups) =>
	[...(el.shadowRoot?.querySelectorAll('h2:not([aria-hidden="true"])') ?? [])]
		.filter((h) => (h as HTMLElement).checkVisibility())
		.map((h) => h.textContent?.trim());

test("cada sección con contenido trae su encabezado, en el orden del inicio", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			next: event("Concierto"),
			byMonth: december(event("Futuro")),
			anytime: [{ event: event("Expo"), daysLeft: 3 }],
			undated: [event("Ramen"), event("Belenes")],
			past: [event("Pasado")],
		});
		// Narrowed, so the folded ideas are on screen too.
		groupsEl.narrowed = true;
	});

	expect(headings(el)).toEqual([
		"Next up",
		"December 2026",
		"Go whenever you like",
		"Ideas with no date",
		"Past",
	]);
	el.remove();
});

test("lo próximo va en grande y el resto en tarjetas compactas", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			next: event("Concierto"),
			byMonth: december(event("Futuro")),
			undated: [event("Ramen")],
		});
	});

	expect(
		[...cards(el)].map((card) => [
			(card as PlanuEventCard).event.title,
			card.hasAttribute("compact"),
		]),
	).toEqual([
		["Concierto", false],
		["Futuro", true],
		["Ramen", true],
	]);
	el.remove();
});

test("lo que se acaba dice cuántos días le quedan", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			anytime: [
				{ event: event("Hoy"), daysLeft: 0 },
				{ event: event("Uno"), daysLeft: 1 },
				{ event: event("Tres"), daysLeft: 3 },
			],
		});
	});

	expect([...cards(el)].map((card) => (card as PlanuEventCard).note)).toEqual([
		"Last day",
		"1 day left",
		"3 days left",
	]);
	el.remove();
});

test("un grupo vacío no deja un encabezado suelto", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ byMonth: december(event("Futuro")) });
	});

	expect(headings(el)).toEqual(["December 2026"]);
	expect(details(el)).toBeNull();
	el.remove();
});

test("el pasado sale plegado cuando hay algo más que mirar", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: december(event("Futuro")),
			past: [event("Pasado")],
		});
	});

	expect(details(el)?.open).toBe(false);
	el.remove();
});

test("el pasado sale abierto si es lo único que hay", async () => {
	// With the fold closed, this screen shows neither a single card nor
	// the empty-list message: just an accordion strip.
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ past: [event("Pasado")] });
	});

	expect(details(el)?.open).toBe(true);
	el.remove();
});

test("el pasado sale abierto cuando el usuario ha acotado el listado", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: december(event("Futuro")),
			past: [event("Feria de abril")],
		});
		groupsEl.narrowed = true;
	});

	expect(details(el)?.open).toBe(true);
	el.remove();
});

test("todos los eventos se pintan, también los del pliegue", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: december(event("A")),
			undated: [event("B")],
			past: [event("C"), event("D")],
		});
	});

	expect(cards(el)).toHaveLength(4);
	el.remove();
});

test("el encabezado del pasado no va dentro del summary del wa-details", async () => {
	// `wa-details` marks its `<summary>` with `role="button"`, and ARIA
	// declares a button's children presentational: a heading there
	// wouldn't exist for heading navigation. Axe doesn't catch it.
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ past: [event("Pasado")] });
	});

	const heading = el.shadowRoot?.querySelector("h2");
	expect(heading?.textContent?.trim()).toBe("Past");
	expect(heading?.closest("wa-details")).toBeNull();
	expect(details(el)?.querySelector("h2")).toBeNull();
	el.remove();
});

test("la tarjeta cuelga del grupo y no es su hermana", async () => {
	// h1 → h2 of the group → h3 of the event. With h2 on the card, the
	// event ended up at the same level as the group and heading navigation
	// gave no structure at all.
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ byMonth: december(event("Concierto")) });
	});

	const card = el.shadowRoot?.querySelector("planu-event-card");
	await (card as unknown as { updateComplete: Promise<unknown> })
		.updateComplete;

	expect(card?.shadowRoot?.querySelector("h2")).toBeNull();
	expect(card?.shadowRoot?.querySelector("h3")?.textContent?.trim()).toBe(
		"Concierto",
	);
	el.remove();
});

test("las tarjetas se pintan, no sólo existen en el DOM", async () => {
	// `querySelectorAll` finds them even if the grid is hidden: a mutant
	// that set `display: none` on `.grid` left green the test that claims
	// "all events get painted".
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: december(event("Futuro")),
			anytime: [{ event: event("Abierto"), daysLeft: 2 }],
		});
	});

	for (const card of cards(el)) {
		expect((card as HTMLElement).checkVisibility()).toBe(true);
	}

	el.remove();
});

test("el pliegue se abre por el atributo, que es como lo usa la vista", async () => {
	// The view passes it with `?narrowed=${...}`, that is, by
	// **attribute**, and the attribute arrives empty. Without
	// `type: Boolean` the property is `""` —falsy— and the fold never
	// opens. The other tests assign the property, which is the one path
	// production doesn't use.
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			past: [event("Pasado")],
			byMonth: december(event("Futuro")),
		});
	});
	expect(details(el)?.open).toBe(false);

	el.setAttribute("narrowed", "");
	await el.updateComplete;

	expect(details(el)?.open).toBe(true);
	el.remove();
});

test("el rótulo del pliegue tiene singular de verdad", async () => {
	// "Show 1 past events" was the most common case, and it isn't
	// decoration: it's the accessible name of the `<summary role="button">`.
	const uno = await mount((groupsEl) => {
		groupsEl.sections = groups({ past: [event("Pasado")] });
	});
	expect(details(uno)?.getAttribute("summary")).toBe("Show 1 past plan");
	uno.remove();

	const dos = await mount((groupsEl) => {
		groupsEl.sections = groups({ past: [event("Uno"), event("Dos")] });
	});
	expect(
		dos.shadowRoot?.querySelector("wa-details")?.getAttribute("summary"),
	).toBe("Show 2 past plans");
	dos.remove();
});

test("cada grupo salvo «Next up» explica qué contiene con una línea visible ligada por aria-describedby; «Next up» oculta su h2 visualmente sin ayuda", async () => {
	// #801 & HU-1456: "Next up" keeps an accessible visually-hidden h2 with no
	// help paragraph; every other group keeps its visible heading and help line.
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			next: event("Concierto"),
			byMonth: december(event("Futuro")),
			anytime: [{ event: event("Expo"), daysLeft: 3 }],
			undated: [event("Ramen")],
			past: [event("Pasado")],
		});
	});

	const root = el.shadowRoot as ShadowRoot;
	const nextSection = root.querySelector("section.next");
	const nextHeading = nextSection?.querySelector("h2");
	expect(nextHeading?.textContent?.trim()).toBe("Next up");
	expect(nextHeading?.classList.contains("wa-visually-hidden")).toBe(true);
	expect(nextHeading?.getAttribute("aria-hidden")).toBeNull();
	expect(nextHeading?.getAttribute("aria-describedby")).toBeNull();
	expect(nextSection?.querySelector(".group-help")).toBeNull();

	const otherHeadings = [...root.querySelectorAll("h2")].filter(
		(h) => h !== nextHeading,
	);
	const helps = otherHeadings.map((heading) => {
		const id = heading.getAttribute("aria-describedby") ?? "";
		const help = root.getElementById(id);
		expect(help, heading.textContent ?? "").not.toBeNull();
		expect((help as HTMLElement).checkVisibility()).toBe(true);
		expect(help?.closest("wa-details")).toBeNull();
		// The ellipsis may cut it on a phone: the full text stays reachable.
		expect(help?.getAttribute("title")).toBe(help?.textContent?.trim());
		return help?.textContent?.trim();
	});

	expect(helps).toEqual([
		"Plans with a date this month.",
		"Open for several days, with no day chosen yet.",
		"Plans that have no date yet.",
		"Plans whose date has already gone by.",
	]);
	el.remove();
});

test("la línea de ayuda ocupa una sola línea con elipsis", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ byMonth: december(event("Futuro")) });
	});

	const help = el.shadowRoot?.querySelector(".group-help") as HTMLElement;
	const style = getComputedStyle(help);
	expect(style.whiteSpace).toBe("nowrap");
	expect(style.overflow).toBe("hidden");
	expect(style.textOverflow).toBe("ellipsis");
	el.remove();
});
