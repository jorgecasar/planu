// The Web Awesome theme, same as `main.ts` loads it. Without it no `--wa-*`
// token resolves, backgrounds stay transparent and axe can't compute
// contrast: it used to return two nodes in `incomplete` —"background color
// could not be determined"— and the rule most likely to break here was being
// tested against a color nobody will ever see.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "@awesome.me/webawesome/dist/styles/themes/default.css";
import axe from "axe-core";
import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./month-calendar.js";
import type { PlanuMonthCalendar } from "./month-calendar.js";

function local(text: string): Date {
	return new Date(text.includes("T") ? text : `${text}T12:00`);
}

function event(
	id: string,
	title: string,
	start: string,
	end?: string,
	allDay = true,
) {
	return {
		id,
		title,
		startDate: local(start),
		endDate: end ? local(end) : null,
		memberIds: [],
		roles: {},
		allDay,
		isPublic: false,
		tags: [],
	} satisfies StoredEvent;
}

const EVENTS: StoredEvent[] = [
	event("1", "Feria del libro", "2026-06-10"),
	event("2", "Congreso", "2026-06-29", "2026-07-02"),
	event("3", "Sin fecha", "2026-06-10"),
];

async function mount(
	setup: (view: PlanuMonthCalendar) => void = () => {},
): Promise<PlanuMonthCalendar> {
	const el = document.createElement("planu-month-calendar");
	el.locale = "es";
	el.month = local("2026-06-15");
	el.today = local("2026-06-17");
	el.events = EVENTS;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function cells(el: PlanuMonthCalendar): HTMLElement[] {
	return [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>('[role="gridcell"]') ??
			[]),
	];
}

/** The cell that has the roving focus. */
function tabbable(el: PlanuMonthCalendar): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			'[role="gridcell"][tabindex="0"]',
		) ?? null
	);
}

/**
 * Presses a key on the cell that currently has focus and returns the event,
 * so you can check whether it was consumed.
 */
async function press(
	el: PlanuMonthCalendar,
	key: string,
	modifiers: KeyboardEventInit = {},
): Promise<KeyboardEvent> {
	tabbable(el)?.focus();
	const domEvent = new KeyboardEvent("keydown", {
		key,
		bubbles: true,
		composed: true,
		cancelable: true,
		...modifiers,
	});
	tabbable(el)?.dispatchEvent(domEvent);
	await el.updateComplete;
	return domEvent;
}

function status(el: PlanuMonthCalendar): string {
	return el.shadowRoot?.querySelector('[role="status"]')?.textContent ?? "";
}

/**
 * An element's accessible name, computed by axe.
 *
 * `textContent` doesn't work for this: it's blind to `aria-hidden` and to
 * whether the text has a box. A `display: none` on the hidden text leaves the
 * cell without a name, and `textContent` doesn't notice.
 */
function accessibleName(node: Element): string {
	axe.setup(document.body);
	try {
		return axe.commons.text.accessibleText(node).replace(/\s+/g, " ").trim();
	} finally {
		axe.teardown();
	}
}

test("axe no encuentra ninguna violación en la rejilla", async () => {
	// F5's acceptance criteria asks for axe on the view, and a date grid is
	// where axe finds problems. Here and not only in the e2e: this way the
	// oracle runs on every `npm test` instead of waiting for a pass that comes
	// late.
	const el = await mount();

	const results = await axe.run(el, {
		runOnly: {
			type: "tag",
			values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		},
	});

	expect(results.violations.map((violation) => violation.id)).toEqual([]);

	el.remove();
});

test("el contraste de la rejilla se mide, no se da por bueno", async () => {
	// `incomplete` means "I couldn't check", and it used to be silently
	// dismissed: without the theme loaded, the cells' background was
	// `rgba(0,0,0,0)` and axe returned "background color could not be
	// determined". Contrast is exactly what depends on tokens here —the
	// filler day and the event chip— so both lists are checked.
	//
	// The pass runs on the grid and not on the whole component because the
	// two toolbar `wa-button`s return "overlapped by another element" due to
	// their own internal structure: that's on Web Awesome, not on T20.
	const el = await mount();
	const grid = el.shadowRoot?.querySelector(".grid");

	const results = await axe.run(grid as HTMLElement, {
		runOnly: { type: "rule", values: ["color-contrast"] },
	});

	expect(results.violations.map((issue) => issue.id)).toEqual([]);
	expect(
		results.incomplete.flatMap((issue) =>
			issue.nodes.map((node) => node.target.join(" ")),
		),
	).toEqual([]);

	el.remove();
});

test("la fecha completa llega al árbol de accesibilidad, no sólo al textContent", async () => {
	// The acceptance criterion is "cells labeled with the full date", and
	// `textContent` doesn't measure that: with the date hidden via
	// `display: none` the node still has text but the cell ends up without an
	// accessible name. This test compares the computed name, which is what
	// the user hears.
	const el = await mount();
	const empty = cells(el).find((cell) => cell.dataset["key"] === "20260602");
	const busy = cells(el).find((cell) => cell.dataset["key"] === "20260610");

	// Without events, the name is the date and nothing else: the day number
	// carries `aria-hidden` so it isn't repeated afterward.
	expect(accessibleName(empty as Element)).toBe("martes, 2 de junio de 2026");

	// With events, the date first and how many after.
	expect(accessibleName(busy as Element)).toBe(
		"miércoles, 10 de junio de 2026 2 plans",
	);

	el.remove();
});

test("el título del mes no es un encabezado", async () => {
	// It only names the grid via `aria-labelledby`; a heading here would
	// break the order of the page it is mounted in.
	const el = await mount();

	expect(el.shadowRoot?.querySelector("#month-title")?.localName).toBe("p");
	el.remove();
});

test("las siete columnas se alinean de verdad", async () => {
	// The rows carry `display: contents` so that the cells become children of
	// the CSS grid. Without that —with `display: block`, for example— the
	// roles are still there and all the ARIA tests pass, but the calendar
	// gets painted as a single column. The geometry is what's checked, since
	// that's what breaks.
	const el = await mount();
	const week = cells(el)
		.slice(0, 7)
		.map((cell) => cell.getBoundingClientRect());

	expect(new Set(week.map((box) => Math.round(box.top))).size).toBe(1);
	expect(new Set(week.map((box) => Math.round(box.left))).size).toBe(7);

	el.remove();
});

test("la rejilla tiene los roles que espera un lector de pantalla", async () => {
	const el = await mount();
	const grid = el.shadowRoot?.querySelector('[role="grid"]');

	expect(grid?.getAttribute("aria-labelledby")).toBe("month-title");
	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"junio de 2026",
	);

	// One header row and five weeks: June 2026 starts on a Monday and has
	// thirty days.
	expect(grid?.querySelectorAll('[role="row"]')).toHaveLength(6);
	expect(grid?.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
	expect(cells(el)).toHaveLength(35);

	el.remove();
});

test("las columnas salen del locale y empiezan por el primer día de su semana", async () => {
	const el = await mount();
	const headers = [
		...(el.shadowRoot?.querySelectorAll('[role="columnheader"]') ?? []),
	];

	expect(headers[0]?.textContent).toContain("lunes");
	expect(headers[6]?.textContent).toContain("domingo");

	const american = await mount((view) => {
		view.locale = "en-US";
	});
	const other = [
		...(american.shadowRoot?.querySelectorAll('[role="columnheader"]') ?? []),
	];

	expect(other[0]?.textContent).toContain("Sunday");
	expect(american.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"June 2026",
	);

	el.remove();
	american.remove();
});

test("cada celda va etiquetada con la fecha completa", async () => {
	const el = await mount();

	expect(cells(el)[0]?.textContent).toContain("lunes, 1 de junio de 2026");
	expect(cells(el)[34]?.textContent).toContain("domingo, 5 de julio de 2026");

	el.remove();
});

test("hoy se marca con aria-current y sólo hoy", async () => {
	const el = await mount();
	const marked = cells(el).filter(
		(cell) => cell.getAttribute("aria-current") === "date",
	);

	expect(marked).toHaveLength(1);
	expect(marked[0]?.textContent).toContain("17 de junio de 2026");

	el.remove();
});

test("los días con planes llevan una marca, también en el relleno", async () => {
	const el = await mount();
	const marked = (key: string) =>
		cells(el)
			.find((cell) => cell.dataset["key"] === key)
			?.querySelector(".mark") != null;

	expect(marked("20260610")).toBe(true);
	// The one that crosses the month's edge is also in the filler cells.
	expect(marked("20260701")).toBe(true);
	expect(marked("20260602")).toBe(false);

	el.remove();
});

test("la rejilla es un único punto de tabulación", async () => {
	const el = await mount();

	expect(
		el.shadowRoot?.querySelectorAll('[role="gridcell"][tabindex="0"]'),
	).toHaveLength(1);
	expect(
		el.shadowRoot?.querySelectorAll('[role="gridcell"][tabindex="-1"]'),
	).toHaveLength(34);

	// And it starts on today, which is what the user expects to find.
	expect(tabbable(el)?.dataset["key"]).toBe("20260617");

	el.remove();
});

test("las flechas mueven el foco por días y por semanas", async () => {
	const el = await mount();

	await press(el, "ArrowRight");
	expect(tabbable(el)?.dataset["key"]).toBe("20260618");
	expect(el.shadowRoot?.activeElement).toBe(tabbable(el));

	await press(el, "ArrowDown");
	expect(tabbable(el)?.dataset["key"]).toBe("20260625");

	await press(el, "ArrowLeft");
	expect(tabbable(el)?.dataset["key"]).toBe("20260624");

	await press(el, "ArrowUp");
	expect(tabbable(el)?.dataset["key"]).toBe("20260617");

	// There's still a single tab stop after moving.
	expect(
		el.shadowRoot?.querySelectorAll('[role="gridcell"][tabindex="0"]'),
	).toHaveLength(1);

	el.remove();
});

test("pinchar en una celda se lleva allí el punto de tabulación", async () => {
	// Otherwise, after clicking day 3 and tabbing away and back, the focus
	// would reappear on a different day: the mouse and the keyboard would
	// stop agreeing.
	const el = await mount();
	const third = cells(el).find((cell) => cell.dataset["key"] === "20260603");

	third?.click();
	await el.updateComplete;

	expect(tabbable(el)?.dataset["key"]).toBe("20260603");

	el.remove();
});

test("pinchar el relleno de otro mes deja el foco donde dice el tabindex", async () => {
	// This is the bug the review found. The template doesn't carry keys, so
	// Lit reuses nodes by position: when jumping to July, the clicked node
	// stayed focused but already held the 29th. The next arrow key made an
	// unexplained twenty-seven-day jump.
	const el = await mount();
	const filler = cells(el).find((cell) => cell.dataset["key"] === "20260701");

	filler?.click();
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"julio de 2026",
	);
	expect(tabbable(el)?.dataset["key"]).toBe("20260701");
	expect(el.shadowRoot?.activeElement).toBe(tabbable(el));

	await press(el, "ArrowRight");
	expect(tabbable(el)?.dataset["key"]).toBe("20260702");

	el.remove();
});

test("las teclas de la rejilla se consumen, y sólo ésas", async () => {
	// Without `preventDefault()` the arrows scroll the page and `Page Down`
	// skips it entirely while the focus moves through the calendar: two
	// things at once.
	const el = await mount();

	expect((await press(el, "ArrowRight")).defaultPrevented).toBe(true);
	expect((await press(el, "Home")).defaultPrevented).toBe(true);
	expect((await press(el, "PageDown")).defaultPrevented).toBe(true);

	// A key that isn't ours goes on its way.
	expect((await press(el, "a")).defaultPrevented).toBe(false);

	el.remove();
});

test("una tecla con modificador no es nuestra", async () => {
	// `Ctrl+Home` means "go to the start of the document". Going through the
	// `Home` branch would swallow it with `preventDefault()` and would also
	// move the focus.
	const el = await mount();
	const before = tabbable(el)?.dataset["key"];

	const domEvent = await press(el, "Home", { ctrlKey: true });

	expect(domEvent.defaultPrevented).toBe(false);
	expect(tabbable(el)?.dataset["key"]).toBe(before);

	el.remove();
});

test("moverse dentro del mismo mes no anuncia nada", async () => {
	// Without the guard, the month would be announced on every keystroke:
	// thirty interruptions to cross a month with the arrow key.
	const el = await mount();

	await press(el, "ArrowRight");
	await press(el, "ArrowDown");
	await press(el, "Home");

	expect(status(el)).toBe("");

	el.remove();
});

test("Inicio y Fin van a los extremos de la semana del locale", async () => {
	const el = await mount();

	// June 17, 2026 is a Wednesday; in Spanish the week runs from the 15th to
	// the 21st.
	await press(el, "Home");
	expect(tabbable(el)?.dataset["key"]).toBe("20260615");

	await press(el, "End");
	expect(tabbable(el)?.dataset["key"]).toBe("20260621");

	el.remove();
});

test("Av Pág y Re Pág cambian de mes y lo anuncian", async () => {
	const el = await mount();

	expect(status(el)).toBe("");

	await press(el, "PageDown");
	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"julio de 2026",
	);
	expect(status(el)).toContain("julio de 2026");
	expect(tabbable(el)?.dataset["key"]).toBe("20260717");

	await press(el, "PageUp");
	expect(status(el)).toContain("junio de 2026");

	el.remove();
});

test("salirse del mes con una flecha arrastra el mes y lo anuncia", async () => {
	const el = await mount((view) => {
		view.today = local("2026-06-01");
	});

	expect(tabbable(el)?.dataset["key"]).toBe("20260601");

	await press(el, "ArrowLeft");
	expect(tabbable(el)?.dataset["key"]).toBe("20260531");
	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"mayo de 2026",
	);
	expect(status(el)).toContain("mayo de 2026");

	el.remove();
});

test("los botones cambian de mes sin robar el foco de la rejilla", async () => {
	const el = await mount();
	button(el, "Next month").click();
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"julio de 2026",
	);
	expect(status(el)).toContain("julio de 2026");
	expect(el.shadowRoot?.activeElement).not.toBe(tabbable(el));

	el.remove();
});

test("cambiar de mes por Av Pág recorta el día al último del destino", async () => {
	// From January 31, February doesn't have 31 days. Without clamping,
	// `Date` overflows and the focus would go to March, skipping past the
	// month the user asked to see.
	const el = await mount((view) => {
		view.month = local("2026-01-15");
		view.today = local("2026-01-31");
	});

	await press(el, "PageDown");
	expect(el.shadowRoot?.querySelector("#month-title")?.textContent).toBe(
		"febrero de 2026",
	);
	expect(tabbable(el)?.dataset["key"]).toBe("20260228");

	el.remove();
});

test("un mes sin nada que ver por teclado sigue teniendo punto de tabulación", async () => {
	// With `today` in another year there's no cell for today: the roving
	// focus still has to land somewhere, or the grid falls outside the tab
	// order.
	const el = await mount((view) => {
		view.today = local("2030-01-01");
	});

	expect(tabbable(el)?.dataset["key"]).toBe("20260601");

	el.remove();
});

test("elegir un día lo avisa hacia fuera, con clic y con teclado", async () => {
	const el = await mount();
	const chosen: number[] = [];
	el.addEventListener("planu-day-selected", (domEvent) => {
		chosen.push((domEvent as CustomEvent<Date>).detail.getDate());
	});

	cells(el)
		.find((cell) => cell.dataset["key"] === "20260610")
		?.click();
	await el.updateComplete;
	await press(el, "Enter");
	await press(el, " ");

	expect(chosen).toEqual([10, 10, 10]);
	el.remove();
});

function button(el: PlanuMonthCalendar, name: string): HTMLElement {
	const found = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.includes(name),
	);
	if (!found) throw new Error(`No button ${name}`);
	return found as HTMLElement;
}

test("«Today» vuelve al mes de hoy y deja hoy como parada de tabulación", async () => {
	const el = await mount();
	button(el, "Next month").click();
	button(el, "Next month").click();
	await el.updateComplete;
	expect(el.month.getMonth()).toBe(7);

	button(el, "Today").click();
	await el.updateComplete;
	expect(el.month.getMonth()).toBe(5);
	expect(tabbable(el)?.getAttribute("aria-current")).toBe("date");
	expect(status(el)).toContain("junio de 2026");
	el.remove();
});

test("hoy se marca con un disco de color, no sólo con un subrayado", async () => {
	const el = await mount();
	const day = (selector: string) =>
		getComputedStyle(
			el.shadowRoot?.querySelector(`${selector} .day`) as Element,
		).backgroundColor;
	const transparent = "rgba(0, 0, 0, 0)";
	expect(day('[aria-current="date"]')).not.toBe(transparent);
	expect(day('[aria-current="false"]')).toBe(transparent);
	// Web Awesome's own brand pill badge, not a disc drawn locally.
	const today = el.shadowRoot?.querySelector('[aria-current="date"] .day');
	expect(today?.localName).toBe("wa-badge");
	expect(today?.getAttribute("variant")).toBe("brand");
	expect(today?.hasAttribute("pill")).toBe(true);
	el.remove();
});

test("el disco de hoy no baja su marca respecto al resto de la semana", async () => {
	const el = await mount((view) => {
		view.events = [event("1", "Viaje", "2026-06-16", "2026-06-18")];
	});
	const markTop = (key: number) =>
		el.shadowRoot
			?.querySelector(`[data-key="${key}"] .mark`)
			?.getBoundingClientRect().top;
	expect(markTop(20260617)).toBe(markTop(20260616));
	expect(markTop(20260618)).toBe(markTop(20260616));
	el.remove();
});

test("a 390 px la barra de navegación no se sale del margen", async () => {
	const el = await mount((view) => {
		view.style.inlineSize = "342px";
	});
	const toolbar = el.shadowRoot?.querySelector(".toolbar") as HTMLElement;
	const edge = toolbar.getBoundingClientRect().right;
	for (const b of el.shadowRoot?.querySelectorAll(".toolbar wa-button") ?? []) {
		expect(b.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
	}
	el.remove();
});
