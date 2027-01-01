import { expect, test } from "vitest";
import "./event-filters.js";
import type { FiltersChange, PlanuEventFilters } from "./event-filters.js";

async function mount(
	availableTags: readonly string[],
): Promise<PlanuEventFilters> {
	const el = document.createElement("planu-event-filters") as PlanuEventFilters;
	el.availableTags = availableTags;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

// Chrome flags fields with no name or no autocomplete hint.
test("every filter field carries a name and turns autocomplete off", async () => {
	const el = await mount(["a"]);
	await pickChooseDates(el);
	const fields = el.shadowRoot?.querySelectorAll("wa-input, wa-checkbox") ?? [];
	expect(fields.length).toBeGreaterThanOrEqual(6);
	for (const field of fields) {
		expect(field.getAttribute("name"), field.outerHTML).toBeTruthy();
		if (field.localName === "wa-input") {
			expect(field.getAttribute("autocomplete"), field.outerHTML).toBe("off");
		}
	}
	el.remove();
});

type CheckboxHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

const box = (el: PlanuEventFilters, tag: string): CheckboxHost | null =>
	el.shadowRoot?.querySelector<CheckboxHost>(`wa-checkbox[value="${tag}"]`) ??
	null;

/**
 * Lets the interaction finish propagating.
 *
 * The native `change` on the `input` doesn't cross the shadow root —it isn't
 * `composed`—, so `wa-checkbox` fires its own after its update cycle.
 * Waiting only on the filter's `updateComplete` arrived before the event:
 * the test passed or not depending on the clock.
 */
const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

/**
 * Clicks the checkbox the way a person would: on the native `input` that
 * `wa-checkbox` hides in its shadow root.
 *
 * Dispatching a synthetic `change` on the host doesn't work for what these
 * tests watch: what `live()` fixes is exactly the divergence between the
 * DOM the user leaves and the last thing Lit wrote, and only a real click
 * produces it.
 */
async function click(el: PlanuEventFilters, tag: string): Promise<void> {
	const host = box(el, tag);
	await host?.updateComplete;
	host?.shadowRoot?.querySelector("input")?.click();
	await settle();
	await el.updateComplete;
}

const isChecked = (el: PlanuEventFilters, tag: string): boolean | undefined =>
	box(el, tag)?.shadowRoot?.querySelector("input")?.checked;

const clearButton = (el: PlanuEventFilters): HTMLElement | null =>
	el.shadowRoot?.querySelector("wa-button.clear") ?? null;

const whenButtons = (el: PlanuEventFilters): HTMLButtonElement[] => [
	...(el.shadowRoot?.querySelectorAll<HTMLButtonElement>(
		'[role="group"] button',
	) ?? []),
];

const whenButton = (
	el: PlanuEventFilters,
	label: string,
): HTMLButtonElement => {
	const found = whenButtons(el).find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`When button "${label}" not found`);
	return found;
};

async function pickChooseDates(el: PlanuEventFilters): Promise<void> {
	whenButton(el, "Choose dates").click();
	await el.updateComplete;
}

const filtersToggle = (el: PlanuEventFilters): HTMLElement | null =>
	el.shadowRoot?.querySelector("wa-button.filters-toggle") ?? null;

/** Through «Filters», as a person would; closed, its fields can't focus. */
async function openDrawer(el: PlanuEventFilters): Promise<void> {
	const drawer = el.shadowRoot?.querySelector("wa-drawer");
	const shown = new Promise((resolve) => {
		drawer?.addEventListener("wa-after-show", resolve, { once: true });
	});
	filtersToggle(el)?.click();
	await shown;
}

type InputHost = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

/**
 * Writes a `wa-input`'s `.value` by its `name` and waits for it to
 * propagate — same reason as in `event-editor.test.ts`: `wa-input` syncs
 * its value from `willUpdate()`, an asynchronous Lit cycle.
 */
async function setField(
	el: PlanuEventFilters,
	name: string,
	value: string,
): Promise<void> {
	const host = el.shadowRoot?.querySelector<InputHost>(`[name="${name}"]`);
	if (!host) throw new Error(`Field "${name}" is not in the DOM`);
	host.value = value;
	host.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await host.updateComplete;
	await el.updateComplete;
}

function listen(el: PlanuEventFilters): FiltersChange[] {
	const seen: FiltersChange[] = [];
	el.addEventListener("planu-filters-change", (event) => {
		seen.push((event as CustomEvent<FiltersChange>).detail);
	});
	return seen;
}

test("sin etiquetas conocidas no se ofrece el grupo", async () => {
	const el = await mount([]);
	expect(el.shadowRoot?.querySelector("wa-checkbox-group")).toBeNull();
	el.remove();
});

test("marcar una etiqueta la emite en el filtro", async () => {
	const el = await mount(["arte", "cine"]);
	const emitted = listen(el);

	await click(el, "cine");

	expect(emitted.at(-1)?.tags).toEqual(["cine"]);
	el.remove();
});

test("limpiar deja las casillas desmarcadas, no sólo el filtro", async () => {
	// This is exactly what `?checked` couldn't achieve: its attribute maps
	// to `defaultChecked`, so the component ignores it after the first
	// interaction and the checkbox stayed painted as checked while the
	// listing already came out unfiltered.
	const el = await mount(["arte", "cine"]);
	const emitted = listen(el);

	await click(el, "cine");
	expect(isChecked(el, "cine")).toBe(true);

	clearButton(el)?.click();
	await settle();
	await el.updateComplete;

	expect(emitted.at(-1)?.tags).toEqual([]);
	expect(isChecked(el, "cine")).toBe(false);
	el.remove();
});

test("una etiqueta seleccionada sigue visible aunque deje de existir", async () => {
	// Filter by "cine", I edit that event and remove the tag: `knownTags`
	// loses it. Painting only `availableTags`, the checkbox would
	// disappear from the DOM with the filter still on and the listing
	// would stay empty forever, with nothing checked to explain it.
	const el = await mount(["arte", "cine"]);
	await click(el, "cine");

	el.availableTags = ["arte"];
	await el.updateComplete;

	expect(box(el, "cine")).not.toBeNull();
	expect(isChecked(el, "cine")).toBe(true);
	el.remove();
});

test("la última etiqueta seleccionada mantiene el grupo en pie", async () => {
	// If it was the user's only one, `availableTags` ends up empty and the
	// whole group would disappear: there wasn't even one checkbox left to
	// uncheck.
	const el = await mount(["cine"]);
	await click(el, "cine");

	el.availableTags = [];
	await el.updateComplete;

	expect(el.shadowRoot?.querySelector("wa-checkbox-group")).not.toBeNull();
	expect(isChecked(el, "cine")).toBe(true);
	el.remove();
});

test("una etiqueta no se pinta dos veces por estar seleccionada", async () => {
	const el = await mount(["arte", "cine"]);
	await click(el, "cine");
	await el.updateComplete;

	expect(
		el.shadowRoot?.querySelectorAll('wa-checkbox[value="cine"]'),
	).toHaveLength(1);
	el.remove();
});

test("reordenar no le mueve el foco a quien navega con el teclado", async () => {
	// What `repeat()`'s key buys. Without it Lit reuses nodes by position:
	// the focus stays on the first checkbox's node, which just had its
	// value rewritten, and the user ends up on "arte" without having
	// clicked anything. The checked state and the label do get reapplied
	// by `live()` and the bindings, so they don't prove anything here.
	const el = await mount(["cine", "teatro"]);
	await openDrawer(el);
	const host = box(el, "cine");
	await host?.updateComplete;
	host?.shadowRoot?.querySelector("input")?.focus();

	// When an event with "arte" is created, `knownTags` reorders and
	// "cine" is no longer first.
	el.availableTags = ["arte", "cine", "teatro"];
	await el.updateComplete;

	const focused = el.shadowRoot?.activeElement as CheckboxHost | null;
	expect(focused?.value).toBe("cine");
	el.remove();
});

// ── Rango con hora (T50) ─────────────────────────────────────────────────────

test("cuatro campos: fecha y hora de inicio, fecha y hora de fin", async () => {
	const el = await mount([]);
	await openDrawer(el);
	await pickChooseDates(el);

	expect(
		el.shadowRoot?.querySelector('[name="from"]')?.getAttribute("type"),
	).toBe("date");
	expect(
		el.shadowRoot?.querySelector('[name="fromTime"]')?.getAttribute("type"),
	).toBe("time");
	expect(
		el.shadowRoot?.querySelector('[name="to"]')?.getAttribute("type"),
	).toBe("date");
	expect(
		el.shadowRoot?.querySelector('[name="toTime"]')?.getAttribute("type"),
	).toBe("time");

	el.remove();
});

test("hora vacía es el día entero, igual que antes de este campo", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await openDrawer(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-12");
	await setField(el, "to", "2026-06-14");

	const last = emitted.at(-1);
	expect(last?.from?.toISOString()).toBe(
		new Date("2026-06-12T00:00:00").toISOString(),
	);
	expect(last?.to?.toISOString()).toBe(
		new Date("2026-06-14T23:59:59").toISOString(),
	);

	el.remove();
});

test("una hora en el rango se combina con su fecha", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await openDrawer(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-12");
	await setField(el, "fromTime", "19:00");
	await setField(el, "to", "2026-06-12");
	await setField(el, "toTime", "20:00");

	const last = emitted.at(-1);
	expect(last?.from?.toISOString()).toBe(
		new Date("2026-06-12T19:00:00").toISOString(),
	);
	// The whole minute of "to" counts: 20:00:59, not 20:00:00, so something
	// that happened at 20:00:30 is still within a range asked for up to 20:00.
	expect(last?.to?.toISOString()).toBe(
		new Date("2026-06-12T20:00:59").toISOString(),
	);

	el.remove();
});

test("la fecha y la hora no se recortan en un grupo de 272 px", async () => {
	// A 320 px phone leaves a 272 px group. The native inputs live in the
	// UA's shadow root, so clipping can't be read off them; instead the host
	// keeps the width measured for en-US Chromium: 144 px for mm/dd/yyyy and
	// 129 px for the 12 h AM/PM time.
	const el = await mount([]);
	await openDrawer(el);
	await pickChooseDates(el);
	const floors = { from: 144, fromTime: 129, to: 144, toTime: 129 };

	for (const width of ["17rem", "20rem", "30rem"]) {
		for (const [name, floor] of Object.entries(floors)) {
			const host = el.shadowRoot?.querySelector(`[name="${name}"]`);
			const group = host?.closest<HTMLElement>(".date-time-group");
			if (group) group.style.inlineSize = width;
			expect(
				host?.getBoundingClientRect().width ?? 0,
				`${name} at ${width}`,
			).toBeGreaterThanOrEqual(floor - 1);
		}
	}

	el.remove();
});

test("limpiar borra también las dos horas", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await openDrawer(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-12");
	await setField(el, "fromTime", "19:00");
	await setField(el, "toTime", "20:30");
	clearButton(el)?.click();
	await settle();
	await el.updateComplete;

	expect(emitted.at(-1)?.from).toBeNull();
	expect(whenButton(el, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);
	await pickChooseDates(el);
	expect(
		(el.shadowRoot?.querySelector('[name="fromTime"]') as InputHost | null)
			?.value,
	).toBe("");
	expect(
		(el.shadowRoot?.querySelector('[name="toTime"]') as InputHost | null)
			?.value,
	).toBe("");

	el.remove();
});

// ── HU-1342: ninguna fecha marcada hasta que se elija ───────────────────────

test("sin filtro de fecha, ninguna opción de fecha aparece marcada", async () => {
	const el = await mount([]);
	await openDrawer(el);

	const buttons = whenButtons(el);
	expect(buttons).toHaveLength(3);
	expect(whenButton(el, "This weekend").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "This month").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);

	el.remove();
});

test("los campos Desde y Hasta solo se muestran tras pulsar Elegir fechas", async () => {
	const el = await mount([]);
	await openDrawer(el);

	expect(el.shadowRoot?.querySelector('[name="from"]')).toBeNull();
	expect(el.shadowRoot?.querySelector('[name="to"]')).toBeNull();
	expect(el.shadowRoot?.querySelector('[name="fromTime"]')).toBeNull();
	expect(el.shadowRoot?.querySelector('[name="toTime"]')).toBeNull();

	await pickChooseDates(el);

	expect(el.shadowRoot?.querySelector('[name="from"]')).not.toBeNull();
	expect(el.shadowRoot?.querySelector('[name="to"]')).not.toBeNull();
	expect(el.shadowRoot?.querySelector('[name="fromTime"]')).not.toBeNull();
	expect(el.shadowRoot?.querySelector('[name="toTime"]')).not.toBeNull();

	el.remove();
});

test("volver a pulsar la opción marcada quita el filtro de fecha", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await openDrawer(el);

	whenButton(el, "This weekend").click();
	await el.updateComplete;
	expect(whenButton(el, "This weekend").getAttribute("aria-pressed")).toBe(
		"true",
	);
	expect(emitted.at(-1)?.from).not.toBeNull();
	expect(emitted.at(-1)?.to).not.toBeNull();

	whenButton(el, "This weekend").click();
	await el.updateComplete;
	expect(whenButton(el, "This weekend").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "This month").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(emitted.at(-1)?.from).toBeNull();
	expect(emitted.at(-1)?.to).toBeNull();

	el.remove();
});

test("las fechas puestas a mano siguen marcadas y visibles al volver a la lista", async () => {
	const first = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	first.ownerId = "MARKER_OWNER_HU1342";
	document.body.append(first);
	await first.updateComplete;
	await openDrawer(first);

	expect(whenButton(first, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);
	await pickChooseDates(first);
	await setField(first, "from", "2026-06-12");
	await setField(first, "to", "2026-06-14");
	first.remove();

	const second = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	second.ownerId = "MARKER_OWNER_HU1342";
	document.body.append(second);
	await second.updateComplete;
	await settle();
	await second.updateComplete;
	await openDrawer(second);

	expect(whenButton(second, "Choose dates").getAttribute("aria-pressed")).toBe(
		"true",
	);
	expect(
		(second.shadowRoot?.querySelector('[name="from"]') as InputHost | null)
			?.value,
	).toBe("2026-06-12");
	expect(
		(second.shadowRoot?.querySelector('[name="to"]') as InputHost | null)
			?.value,
	).toBe("2026-06-14");
	expect(second.shadowRoot?.querySelector('[name="from"]')).not.toBeNull();
	expect(second.shadowRoot?.querySelector('[name="to"]')).not.toBeNull();

	second.remove();
});

test("limpiar todos los filtros deja ninguna opción de fecha marcada y sin campos", async () => {
	const el = await mount([]);
	await openDrawer(el);

	await pickChooseDates(el);
	await setField(el, "from", "2026-06-12");
	expect(clearButton(el)).not.toBeNull();

	clearButton(el)?.click();
	await settle();
	await el.updateComplete;

	expect(whenButton(el, "This weekend").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "This month").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(el, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(el.shadowRoot?.querySelector('[name="from"]')).toBeNull();
	expect(el.shadowRoot?.querySelector('[name="to"]')).toBeNull();

	el.remove();
});

test("un estado recordado sin fecha no se muestra como filtrado", async () => {
	const first = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	first.ownerId = "MARKER_OWNER_HU1342_CLEAN";
	document.body.append(first);
	await first.updateComplete;
	// interact to store remembered state (default no date, no search)
	await openDrawer(first);
	whenButton(first, "This month").click();
	await first.updateComplete;
	whenButton(first, "This month").click(); // toggle off -> no date filter
	await first.updateComplete;
	first.remove();

	const second = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	second.ownerId = "MARKER_OWNER_HU1342_CLEAN";
	document.body.append(second);
	await second.updateComplete;
	await settle();
	await second.updateComplete;

	expect(clearButton(second)).toBeNull();
	await openDrawer(second);
	expect(whenButton(second, "This weekend").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(second, "This month").getAttribute("aria-pressed")).toBe(
		"false",
	);
	expect(whenButton(second, "Choose dates").getAttribute("aria-pressed")).toBe(
		"false",
	);

	second.remove();
});

test("con sólo una búsqueda, «Limpiar filtros» está a la vista", async () => {
	const el = await mount([]);
	el.style.inlineSize = "14rem"; // narrower than search + both buttons
	expect(clearButton(el)).toBeNull();
	const before = el.getBoundingClientRect().height;

	const search = el.shadowRoot?.querySelector<InputHost>('[name="search"]');
	if (search) search.value = "concierto";
	search?.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;

	expect(clearButton(el)).not.toBeNull();
	// End slot, not a new row (that cost ~51px): same height, within a line box.
	expect(el.getBoundingClientRect().height).toBeLessThan(before + 2);
	el.remove();
});

test("la búsqueda queda fuera del cajón y el resto dentro", async () => {
	const el = await mount(["cine"]);
	await pickChooseDates(el);
	const inDrawer = (selector: string) =>
		el.shadowRoot
			?.querySelector("wa-drawer")
			?.contains(el.shadowRoot.querySelector(selector));

	expect(inDrawer('[name="search"]')).toBe(false);
	for (const selector of [
		"wa-radio-group",
		'[name="toTime"]',
		"wa-checkbox-group",
	])
		expect(inDrawer(selector)).toBe(true);
	el.remove();
});

test("«Filtros» abre el cajón, también tras cerrarlo desde dentro", async () => {
	// Escape, close button and backdrop bypass the component: stale `true`
	// state would make the next click a no-op.
	const el = await mount([]);
	const drawer = el.shadowRoot?.querySelector("wa-drawer") as
		| (HTMLElement & { open: boolean })
		| null;
	expect(drawer?.open).toBe(false);
	await openDrawer(el);
	expect(drawer?.open).toBe(true);

	const hidden = new Promise((resolve) => {
		drawer?.addEventListener("wa-after-hide", resolve, { once: true });
	});
	drawer?.shadowRoot
		?.querySelector<HTMLElement>('[part~="close-button"]')
		?.click();
	await hidden;
	await el.updateComplete;
	expect(drawer?.open).toBe(false);

	await openDrawer(el);
	expect(drawer?.open).toBe(true);
	el.remove();
});

// ── «Filters (n)» (GH-188) ───────────────────────────────────────────────────

const toggleText = (el: PlanuEventFilters): string =>
	filtersToggle(el)?.textContent?.trim() ?? "";

test("the phone filter counter counts «This weekend» and «This month» when selected", async () => {
	const el = await mount([]);
	expect(toggleText(el)).toBe("Filters");

	whenButton(el, "This weekend").click();
	await el.updateComplete;
	expect(toggleText(el)).toBe("Filters (1)");

	whenButton(el, "This month").click();
	await el.updateComplete;
	expect(toggleText(el)).toBe("Filters (1)");
	el.remove();
});

test("going back to the dates option with no date filled in does not leave a date filter counted or applied", async () => {
	const el = await mount([]);
	const emitted = listen(el);

	whenButton(el, "This weekend").click();
	await el.updateComplete;

	whenButton(el, "Choose dates").click();
	await el.updateComplete;

	expect(toggleText(el)).toBe("Filters");
	const last = emitted.at(-1);
	expect(last?.from ?? null).toBeNull();
	expect(last?.to ?? null).toBeNull();
	el.remove();
});

test("el botón cuenta los filtros activos, no la búsqueda", async () => {
	const el = await mount(["arte", "cine"]);
	expect(toggleText(el)).toBe("Filters");

	const search = el.shadowRoot?.querySelector<InputHost>('[name="search"]');
	if (search) search.value = "concierto";
	search?.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
	expect(toggleText(el)).toBe("Filters");

	await click(el, "cine");
	expect(toggleText(el)).toBe("Filters (1)");

	await click(el, "arte");
	await pickChooseDates(el);
	await setField(el, "from", "2026-06-12");
	expect(toggleText(el)).toBe("Filters (3)");

	clearButton(el)?.click();
	await settle();
	await el.updateComplete;
	expect(toggleText(el)).toBe("Filters");
	el.remove();
});

test("tras «Limpiar filtros» el foco queda en la búsqueda, no en el body", async () => {
	const el = await mount([]);
	const search = el.shadowRoot?.querySelector<InputHost>('[name="search"]');
	if (search) search.value = "concierto";
	search?.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;

	clearButton(el)?.click();
	await settle();
	await el.updateComplete;

	expect(clearButton(el)).toBeNull();
	expect(el.shadowRoot?.activeElement).toBe(search);
	el.remove();
});

test("el selector «hasta» no admite fechas anteriores a «desde», y viceversa", async () => {
	const el = await mount([]);
	await pickChooseDates(el);
	const attr = (name: string, attribute: string) =>
		el.shadowRoot?.querySelector(`[name="${name}"]`)?.getAttribute(attribute) ??
		null;

	expect(attr("to", "min")).toBeNull();
	expect(attr("from", "max")).toBeNull();

	await setField(el, "from", "2026-06-12");
	expect(attr("to", "min")).toBe("2026-06-12");

	await setField(el, "to", "2026-06-20");
	expect(attr("from", "max")).toBe("2026-06-20");

	// wa-input must hand the limits down to the native date pickers.
	const native = (name: string) =>
		el.shadowRoot
			?.querySelector(`[name="${name}"]`)
			?.shadowRoot?.querySelector("input");
	expect(native("to")?.min).toBe("2026-06-12");
	expect(native("from")?.max).toBe("2026-06-20");

	el.remove();
});

test("una fecha escrita fuera del rango se ajusta al límite de la otra", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-12");
	await setField(el, "to", "2026-06-01");
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-12T23:59:59").toISOString(),
	);

	await setField(el, "from", "2026-06-30");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-12T00:00:00").toISOString(),
	);

	el.remove();
});

test("los filtros se recuperan al volver (crear o editar), y no pasan a otra cuenta", async () => {
	const first = await mount(["arte", "cine"]);
	first.ownerId = "u-filters";
	await first.updateComplete;
	await click(first, "arte");
	first.remove();

	const back = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	back.availableTags = ["arte", "cine"];
	back.ownerId = "u-filters";
	const seen = listen(back);
	document.body.append(back);
	await back.updateComplete;
	await settle();
	await back.updateComplete;

	expect(seen.at(-1)?.tags).toEqual(["arte"]);
	expect(isChecked(back, "arte")).toBe(true);
	back.remove();

	const other = document.createElement(
		"planu-event-filters",
	) as PlanuEventFilters;
	other.availableTags = ["arte", "cine"];
	other.ownerId = "u-other";
	const none = listen(other);
	document.body.append(other);
	await other.updateComplete;
	await settle();
	expect(none).toHaveLength(0);
	expect(isChecked(other, "arte")).toBe(false);
	other.remove();
});

// ── Un solo extremo (HU-1001) ────────────────────────────────────────────────

test("con sólo «desde» sin hora el rango cubre el día entero y con hora explícita deja «hasta» vacío", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-15");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	// Explicit time keeps the single-end instant, including 00:00.
	await setField(el, "fromTime", "19:00");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T19:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to).toBeNull();

	await setField(el, "fromTime", "00:00");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to).toBeNull();

	await setField(el, "fromTime", "");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	el.remove();
});

test("con sólo «hasta» sin hora el rango cubre el día entero y con hora explícita deja «desde» vacío", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await pickChooseDates(el);

	await setField(el, "to", "2026-06-15");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	// Explicit time keeps the single-end instant, including 23:59.
	await setField(el, "toTime", "14:00");
	expect(emitted.at(-1)?.from).toBeNull();
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T14:00:59").toISOString(),
	);

	await setField(el, "toTime", "23:59");
	expect(emitted.at(-1)?.from).toBeNull();
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	await setField(el, "toTime", "");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	el.remove();
});

test("vaciar uno de los dos extremos sin hora deja el día entero del extremo restante", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	await pickChooseDates(el);

	await setField(el, "from", "2026-06-15");
	await setField(el, "to", "2026-06-18");
	await setField(el, "to", "");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-15T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-15T23:59:59").toISOString(),
	);

	await setField(el, "to", "2026-06-18");
	await setField(el, "from", "");
	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-18T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-18T23:59:59").toISOString(),
	);

	el.remove();
});

// ── Filtro «Cuándo» (HU-1293) ────────────────────────────────────────────────

function findWhenOption(
	el: PlanuEventFilters,
	label: string,
): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;
	const candidates = root.querySelectorAll<HTMLElement>(
		'wa-button, button, wa-radio, summary, wa-details, [role="button"], [role="radio"], [role="tab"]',
	);
	for (const candidate of candidates) {
		const text = candidate.textContent?.trim();
		const summary = candidate.getAttribute("summary")?.trim();
		if (text === label || summary === label) {
			return candidate;
		}
	}
	return null;
}

async function selectWhenOption(
	el: PlanuEventFilters,
	label: string,
): Promise<HTMLElement | null> {
	const option = findWhenOption(el, label);
	if (!option) return null;
	if (option.localName === "wa-details") {
		option.shadowRoot?.querySelector<HTMLElement>("summary")?.click();
	} else {
		option.click();
	}
	await settle();
	await el.updateComplete;
	return option;
}

function localDayParts(date: Date | null | undefined) {
	if (!date) return null;
	return {
		year: date.getFullYear(),
		month: date.getMonth() + 1,
		day: date.getDate(),
		hours: date.getHours(),
		minutes: date.getMinutes(),
		seconds: date.getSeconds(),
	};
}

function expectedWeekend(today: Date) {
	const day = today.getDay();
	const offsetToSaturday = day === 0 ? -1 : 6 - day;
	const saturday = new Date(
		today.getFullYear(),
		today.getMonth(),
		today.getDate() + offsetToSaturday,
		0,
		0,
		0,
	);
	const sunday = new Date(
		saturday.getFullYear(),
		saturday.getMonth(),
		saturday.getDate() + 1,
		23,
		59,
		59,
	);
	return { from: localDayParts(saturday), to: localDayParts(sunday) };
}

function expectedMonth(today: Date) {
	const from = new Date(
		today.getFullYear(),
		today.getMonth(),
		today.getDate(),
		0,
		0,
		0,
	);
	const to = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
	return { from: localDayParts(from), to: localDayParts(to) };
}

test("el filtro «Cuándo» ofrece «Este fin de semana», «Este mes» y «Elegir fechas» junto a las etiquetas", async () => {
	const el = await mount(["arte", "cine"]);
	const drawer = el.shadowRoot?.querySelector("wa-drawer");

	const weekend = findWhenOption(el, "This weekend");
	const month = findWhenOption(el, "This month");
	const chooseDates = findWhenOption(el, "Choose dates");

	expect(weekend).not.toBeNull();
	expect(month).not.toBeNull();
	expect(chooseDates).not.toBeNull();
	expect(drawer?.contains(weekend)).toBe(true);
	expect(drawer?.contains(month)).toBe(true);
	expect(drawer?.contains(chooseDates)).toBe(true);
	expect(box(el, "arte")).not.toBeNull();
	expect(box(el, "cine")).not.toBeNull();
	el.remove();
});

test("elegir «Este fin de semana» emite el rango del sábado y domingo actual o próximo", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	const expected = expectedWeekend(new Date());

	const option = await selectWhenOption(el, "This weekend");
	expect(option).not.toBeNull();
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(expected.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(expected.to);
	expect(clearButton(el)).not.toBeNull();
	el.remove();
});

test("elegir «Este mes» emite desde hoy hasta el último día del mes", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	const expected = expectedMonth(new Date());

	const option = await selectWhenOption(el, "This month");
	expect(option).not.toBeNull();
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(expected.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(expected.to);
	expect(clearButton(el)).not.toBeNull();
	el.remove();
});

test("cambiar entre los rangos de «Cuándo» y limpiar actualiza el rango emitido", async () => {
	const el = await mount([]);
	const emitted = listen(el);
	const today = new Date();
	const weekend = expectedWeekend(today);
	const month = expectedMonth(today);

	expect(await selectWhenOption(el, "This weekend")).not.toBeNull();
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(weekend.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(weekend.to);

	expect(await selectWhenOption(el, "This month")).not.toBeNull();
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(month.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(month.to);

	clearButton(el)?.click();
	await settle();
	await el.updateComplete;

	expect(emitted.at(-1)?.from).toBeNull();
	expect(emitted.at(-1)?.to).toBeNull();
	el.remove();
});

test("«Elegir fechas» permite indicar un rango personalizado y emite esas fechas", async () => {
	const el = await mount([]);
	const emitted = listen(el);

	expect(await selectWhenOption(el, "Choose dates")).not.toBeNull();
	await setField(el, "from", "2026-06-12");
	await setField(el, "to", "2026-06-14");

	expect(emitted.at(-1)?.from?.toISOString()).toBe(
		new Date("2026-06-12T00:00:00").toISOString(),
	);
	expect(emitted.at(-1)?.to?.toISOString()).toBe(
		new Date("2026-06-14T23:59:59").toISOString(),
	);
	el.remove();
});

test("un rango de «Cuándo» se combina con las etiquetas seleccionadas", async () => {
	const el = await mount(["arte", "cine"]);
	const emitted = listen(el);
	const today = new Date();
	const weekend = expectedWeekend(today);
	const month = expectedMonth(today);

	expect(await selectWhenOption(el, "This weekend")).not.toBeNull();
	await click(el, "cine");

	expect(emitted.at(-1)?.tags).toEqual(["cine"]);
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(weekend.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(weekend.to);

	expect(await selectWhenOption(el, "This month")).not.toBeNull();
	expect(emitted.at(-1)?.tags).toEqual(["cine"]);
	expect(localDayParts(emitted.at(-1)?.from)).toEqual(month.from);
	expect(localDayParts(emitted.at(-1)?.to)).toEqual(month.to);
	el.remove();
});
