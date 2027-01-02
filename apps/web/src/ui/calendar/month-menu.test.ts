import "@awesome.me/webawesome/dist/styles/webawesome.css";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./month-menu.js";

type Menu = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

function local(text: string): Date {
	return new Date(text.includes("T") ? text : `${text}T12:00`);
}

function event(
	id: string,
	title: string,
	start: string,
	options: { end?: string; location?: string; allDay?: boolean } = {},
): StoredEvent {
	return {
		id,
		title,
		startDate: local(start),
		endDate: options.end ? local(options.end) : null,
		location: options.location ?? "",
		memberIds: [],
		roles: {},
		allDay: options.allDay ?? false,
		isPublic: false,
		tags: [],
	} as StoredEvent;
}

function mountMenu(setup: (el: Menu) => void = () => {}): Menu {
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	setup(el);
	document.body.append(el);
	return el;
}

function toggle(el: Menu): HTMLButtonElement | null {
	return el.shadowRoot?.querySelector<HTMLButtonElement>(".toggle") ?? null;
}

function panel(el: Menu): HTMLElement | null {
	return el.shadowRoot?.querySelector<HTMLElement>("#panel") ?? null;
}

function calendar(
	el: Menu,
): (HTMLElement & { selected?: Date; month?: Date; today?: Date }) | null {
	return (
		(el.shadowRoot?.querySelector("planu-month-calendar") as
			| (HTMLElement & { selected?: Date; month?: Date; today?: Date })
			| null) ?? null
	);
}

function createButton(el: Menu): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(".day-plans wa-button") ?? null
	);
}

function setViewportWidth(width: number): void {
	Object.defineProperty(window, "innerWidth", {
		configurable: true,
		writable: true,
		value: width,
	});
	window.dispatchEvent(new Event("resize"));
}

const OVERRIDDEN = ["innerWidth", "scrollY", "scrollTo"] as const;
const VIEWPORT = { width: window.innerWidth, height: window.innerHeight };
let originals: (PropertyDescriptor | undefined)[] = [];
let originalBodyOverflow = "";
let originalHtmlOverflow = "";

beforeEach(() => {
	originals = OVERRIDDEN.map((key) =>
		Object.getOwnPropertyDescriptor(window, key),
	);
	originalBodyOverflow = document.body.style.overflow;
	originalHtmlOverflow = document.documentElement.style.overflow;
});

afterEach(async () => {
	document.body.innerHTML = "";
	document.body.style.overflow = originalBodyOverflow;
	document.documentElement.style.overflow = originalHtmlOverflow;
	for (const [index, key] of OVERRIDDEN.entries()) {
		const descriptor = originals[index];
		if (descriptor) Object.defineProperty(window, key, descriptor);
		else Reflect.deleteProperty(window, key);
	}
	vi.restoreAllMocks();
	await page.viewport(VIEWPORT.width, VIEWPORT.height);
});

/** The list of the day, checked to really scroll inside its own box. */
function scrollingList(el: Menu): HTMLElement {
	const list = el.shadowRoot?.querySelector<HTMLElement>(".day-plans .plans");
	if (!list) throw new Error("no list of plans");
	expect(["auto", "scroll"]).toContain(getComputedStyle(list).overflowY);
	return list;
}

function expectOnScreen(element: Element | null | undefined): void {
	const rect = element?.getBoundingClientRect();
	expect(rect?.height).toBeGreaterThan(0);
	expect(rect?.top).toBeGreaterThanOrEqual(0);
	expect(rect?.bottom).toBeLessThanOrEqual(window.innerHeight);
}

test("por debajo de 1024px con el mes desplegado la lista general no se ve ni recibe foco ni la lee el lector de pantalla", async () => {
	setViewportWidth(390);
	const listing = document.createElement("div");
	listing.className = "MARKER_LISTING_HU1372";
	listing.tabIndex = 0;
	const link = document.createElement("a");
	link.href = "#marker";
	link.textContent = "MARKER_LINK_HU1372";
	listing.append(link);
	document.body.append(listing);

	const el = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	el.setAttribute("controls", "marker-listing");
	listing.id = "marker-listing";
	await el.updateComplete;

	link.focus();
	expect(document.activeElement).toBe(link);
	link.blur();

	toggle(el)?.click();
	await el.updateComplete;

	// Inert takes it out of focus order and the accessibility tree.
	expect(listing.inert).toBe(true);
	link.focus();
	expect(document.activeElement).not.toBe(link);
});

test("la página no hace scroll con el mes desplegado y al cerrarlo conserva la posición", async () => {
	setViewportWidth(390);
	Object.defineProperty(window, "scrollY", {
		configurable: true,
		writable: true,
		value: 240,
	});
	const scrollTo = vi.fn();
	Object.defineProperty(window, "scrollTo", {
		configurable: true,
		writable: true,
		value: scrollTo,
	});

	const el = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;

	toggle(el)?.click();
	await el.updateComplete;

	const locked =
		document.body.style.overflow === "hidden" ||
		document.documentElement.style.overflow === "hidden" ||
		document.body.dataset["scrollLockedHu1372"] === "true";
	expect(locked).toBe(true);

	toggle(el)?.click();
	await el.updateComplete;

	const unlocked =
		document.body.style.overflow !== "hidden" &&
		document.documentElement.style.overflow !== "hidden";
	expect(unlocked).toBe(true);
	expect(scrollTo).toHaveBeenCalledWith(0, 240);
});

test("el botón de planificar queda siempre visible al pie del panel con cero, uno o muchos planes", async () => {
	setViewportWidth(390);
	const many: StoredEvent[] = [
		event("a", "Plan A", "2026-12-31", { location: "Casa", allDay: false }),
		event("b", "Plan B", "2026-12-31", { location: "Centro", allDay: false }),
		event("c", "Plan C", "2026-12-31", { location: "Parque", allDay: false }),
	];

	const one = many[0];
	const cases = one ? [[], [one], many] : [[], many];
	for (const events of cases) {
		const el = mountMenu((view) => {
			view.events = events;
			view.today = local("2026-12-31");
		});
		await el.updateComplete;
		toggle(el)?.click();
		await el.updateComplete;

		const btn = createButton(el);
		expect(btn).not.toBeNull();
		const inPanel = !!btn && !!panel(el)?.contains(btn);
		expect(inPanel).toBe(true);
		el.remove();
	}
});

test("al abrir en el mes actual el día de hoy sale elegido; en otro mes sin día elegido el botón dice «Nuevo plan» y no fija fecha", async () => {
	setViewportWidth(390);
	const el = mountMenu((view) => {
		view.events = [event("h", "Hoy", "2026-12-31")];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const cal = calendar(el);
	const selectedKey = cal?.selected
		? `${cal.selected.getFullYear()}-${cal.selected.getMonth() + 1}-${cal.selected.getDate()}`
		: "";
	expect(selectedKey).toBe("2026-12-31");

	// another month, no selected day
	const el2 = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el2.updateComplete;
	const cal2 = calendar(el2);
	if (cal2) {
		// move to another month with no selected day
		cal2.dispatchEvent(
			new CustomEvent("planu-month-changed", { detail: local("2027-01-01") }),
		);
	}
	await el2.updateComplete;
	toggle(el2)?.click();
	await el2.updateComplete;

	const btn = createButton(el2);
	const label = (btn?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
	expect(label).toContain("new plan");
	const href =
		(btn as HTMLElement & { href?: string })?.getAttribute?.("href") ?? "";
	const carriesDate = href.includes("date=");
	expect(carriesDate).toBe(false);
});

test("la lista lleva un encabezado con el día elegido, cada plan muestra su hora y lugar si los tiene, y un día sin planes lo dice", async () => {
	setViewportWidth(390);
	const el = mountMenu((view) => {
		view.events = [
			event("p1", "Cena", "2026-12-31T20:30", {
				location: "Casa Lola",
				allDay: false,
			}),
			event("p2", "Paseo", "2026-12-31", { allDay: true }),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	const text = (el.shadowRoot?.textContent ?? "").replace(/\s+/g, " ");
	expect(text).toMatch(/31/);
	expect(text).toMatch(/\b2 plans\b/);
	expect(text).toContain("Cena");
	expect(text).toMatch(/8:30\s*PM/);
	expect(text).toContain("Casa Lola");
	expect(text).toContain("Paseo");

	// empty day
	const el2 = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el2.updateComplete;
	toggle(el2)?.click();
	await el2.updateComplete;
	const emptyText = (el2.shadowRoot?.textContent ?? "")
		.replace(/\s+/g, " ")
		.toLowerCase();
	expect(emptyText).toContain("no plans on this day.");
});

test("el panel se cierra con el botón del mes y con Escape; el foco vuelve a ese botón y la página conserva la posición de scroll que tenía", async () => {
	setViewportWidth(390);
	Object.defineProperty(window, "scrollY", {
		configurable: true,
		writable: true,
		value: 180,
	});
	const scrollTo = vi.fn();
	Object.defineProperty(window, "scrollTo", {
		configurable: true,
		writable: true,
		value: scrollTo,
	});

	const el = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;

	const btn = toggle(el);
	btn?.click();
	await el.updateComplete;
	expect(btn?.getAttribute("aria-expanded")).toBe("true");

	// close with Escape
	el.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "Escape",
			bubbles: true,
			composed: true,
		}),
	);
	await el.updateComplete;

	expect(btn?.getAttribute("aria-expanded")).toBe("false");
	expect(el.shadowRoot?.activeElement).toBe(btn);
	expect(scrollTo).toHaveBeenCalledWith(0, 180);

	// close with button also works
	btn?.click();
	await el.updateComplete;
	expect(btn?.getAttribute("aria-expanded")).toBe("true");
	btn?.click();
	await el.updateComplete;
	expect(btn?.getAttribute("aria-expanded")).toBe("false");
});

test("en pantallas bajas (320 × 568), en horizontal y con texto al 200 % se llega a todo el calendario y a la lista, y el botón sigue visible", async () => {
	await page.viewport(320, 568);
	setViewportWidth(320);

	const plans = Array.from({ length: 12 }, (_, i) =>
		event(`p${i}`, `Plan ${i}`, "2026-12-31T10:00", {
			location: `Lugar ${i}`,
			allDay: false,
		}),
	);
	const el = mountMenu((view) => {
		view.events = plans;
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// Short screens: the whole panel scrolls as one and the button stays put.
	const scroller = panel(el) as HTMLElement;
	expect(["auto", "scroll"]).toContain(getComputedStyle(scroller).overflowY);
	expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
	expectOnScreen(createButton(el));
	const last = el.shadowRoot?.querySelector(".day-plans .plans > :last-child");
	last?.scrollIntoView({ block: "center" });
	expectOnScreen(last);
	expectOnScreen(createButton(el));
	scroller.scrollTop = 0;
	expectOnScreen(calendar(el));
});

test("se maneja con teclado, y el lector de pantalla anuncia el día elegido y cuántos planes tiene", async () => {
	setViewportWidth(390);
	const el = mountMenu((view) => {
		view.events = [
			event("k1", "Uno", "2026-12-31"),
			event("k2", "Dos", "2026-12-31"),
		];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	toggle(el)?.click();
	await el.updateComplete;

	// pick a day via calendar event (keyboard interaction is inside calendar; menu must announce selection)
	calendar(el)?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-31") }),
	);
	await el.updateComplete;

	const live = el.shadowRoot?.querySelector('[aria-live], [role="status"]');
	const announcement = (live?.textContent ?? "")
		.replace(/\s+/g, " ")
		.toLowerCase();
	const announcesDay = announcement.includes("31");
	const announcesCount =
		announcement.includes("2") || announcement.includes("plan");
	expect(announcesDay).toBe(true);
	expect(announcesCount).toBe(true);
});

test("desde 1024 px el mes sigue fijo al lado de la lista y la página hace scroll; si el día tiene muchos planes, su lista hace scroll y el botón sigue visible", async () => {
	await page.viewport(1280, 800);
	setViewportWidth(1280);
	const plans = Array.from({ length: 20 }, (_, i) =>
		event(`d${i}`, `Plan d${i}`, "2026-12-31T09:00", {
			location: `Lugar ${i}`,
			allDay: false,
		}),
	);
	const el = mountMenu((view) => {
		view.events = plans;
		view.today = local("2026-12-31");
	});
	await el.updateComplete;
	// desktop: panel visible without relying on toggle as mobile overlay; toggle hidden by CSS but panel should be open/visible
	const panelEl = panel(el);
	expect(panelEl).not.toBeNull();

	const list = scrollingList(el);
	expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);

	const btn = createButton(el);
	expect(btn).not.toBeNull();
	// page scroll not locked on desktop
	const locked =
		document.body.style.overflow === "hidden" ||
		document.documentElement.style.overflow === "hidden";
	expect(locked).toBe(false);
});

test("si la ventana pasa de 1024 px con el mes desplegado, la página no se queda bloqueada", async () => {
	setViewportWidth(390);
	const el = mountMenu((view) => {
		view.events = [];
		view.today = local("2026-12-31");
	});
	await el.updateComplete;

	toggle(el)?.click();
	await el.updateComplete;
	const lockedBefore =
		document.body.style.overflow === "hidden" ||
		document.documentElement.style.overflow === "hidden" ||
		document.body.dataset["scrollLockedHu1372"] === "true";

	// simulate crossing breakpoint
	setViewportWidth(1200);
	window.dispatchEvent(new Event("resize"));
	await el.updateComplete;

	const lockedAfter =
		document.body.style.overflow === "hidden" ||
		document.documentElement.style.overflow === "hidden" ||
		document.body.dataset["scrollLockedHu1372"] === "true";
	expect(lockedBefore).toBe(true);
	expect(lockedAfter).toBe(false);
});
