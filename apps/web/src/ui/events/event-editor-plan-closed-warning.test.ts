/**
 * Unit tests for HU-1174: choosing when to go in `planu-event-editor`, below
 * opening hours, with an immediate warning next to the field if the chosen day
 * or time is closed, and duration tucked under "More options".
 *
 * Expected DOM contract inside `planu-event-editor`'s shadow root:
 * - Plan fieldset (containing `[name="plannedDate"]` and `[name="plannedTime"]`)
 *   appears after the opening hours section (`details[data-field="hours"]`).
 * - Closed-day / closed-time warnings appear next to the plan fields: either
 *   inside the plan `<fieldset>` (e.g. `[role="status"]`, `wa-callout`,
 *   `<small>`, `<p>`) or as a `hint` / `[slot="hint"]` on `plannedDate` or
 *   `plannedTime`.
 * - Duration (`[name="plannedDurationMin"]`) lives inside a `<details>`
 *   collapsed by default whose `<summary>` reads "More options" ("Más opciones"
 *   in Spanish).
 */

import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test, vi } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import type { Shift } from "../../domain/opening-hours.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

document.documentElement.classList.add(
	"wa-theme-planu",
	"wa-palette-default",
	"wa-light",
);

type FieldControl = HTMLElement & {
	value?: string | null;
	updateComplete?: Promise<unknown>;
};

/** Mon/Wed/Fri Jan 4–15 2027, 10:00–14:00. */
const SAMPLE_SHIFT: Shift = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 0, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

afterEach(() => {
	document.body.replaceChildren();
});

function fakeRepository() {
	const calls: { values: PlanuEvent; id?: string }[] = [];
	return {
		calls,
		create: async (values: PlanuEvent) => {
			calls.push({ values });
			return { id: "new-id" };
		},
		update: async (id: string, values: PlanuEvent) => {
			calls.push({ values, id });
		},
	};
}

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Winter exhibition",
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		kind: "window",
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	const controls = el.shadowRoot?.querySelectorAll<FieldControl>(
		"wa-input, wa-button, wa-callout, wa-tag",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(event: StoredEvent) {
	const repository = fakeRepository();
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = repository;
	internals["user"] = { uid: "abc" };
	el.event = event;
	el.open = true;
	document.body.append(el);
	await settle(el);
	return { el, repository };
}

function field(el: PlanuEventEditor, name: string): FieldControl | null {
	return el.shadowRoot?.querySelector<FieldControl>(`[name="${name}"]`) ?? null;
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	if (!input) throw new Error(`Field "${name}" is not in the DOM`);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await settle(el);
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function isVisible(el: HTMLElement): boolean {
	if (el.hidden) return false;
	const closedDetails = el.closest("details:not([open])");
	if (closedDetails && !el.closest("summary")) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function planFieldset(el: PlanuEventEditor): HTMLElement | null {
	return field(el, "plannedDate")?.closest<HTMLElement>("fieldset") ?? null;
}

/**
 * Collects visible warning messages rendered next to the plan fields:
 * inside the plan fieldset or via `hint` / `[slot="hint"]` on Day or Time.
 */
function planWarningTexts(el: PlanuEventEditor): string[] {
	const container = planFieldset(el);
	if (!container) return [];
	const texts: string[] = [];

	for (const name of ["plannedDate", "plannedTime"]) {
		const input = field(el, name);
		if (!input) continue;
		const hintAttr = input.getAttribute("hint")?.trim();
		if (hintAttr) texts.push(hintAttr);
		const hintSlot = normalizedText(input.querySelector('[slot="hint"]'));
		if (hintSlot) texts.push(hintSlot);
	}

	const notices = container.querySelectorAll<HTMLElement>(
		'[role="status"], wa-callout, small, p',
	);
	for (const node of notices) {
		if (!isVisible(node)) continue;
		if (node.closest("details") && !node.closest("details[open]")) continue;
		const text = normalizedText(node);
		if (text) texts.push(text);
	}

	return texts;
}

function submit(el: PlanuEventEditor): void {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
}

test("elegir un día cerrado muestra el aviso junto al campo sin impedir guardar", async () => {
	// Monday Jan 4 2027 is explicitly closed even though Mon is in the shift.
	const { el, repository } = await mount(
		storedEvent({
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 4)],
		}),
	);

	expect(planWarningTexts(el)).toHaveLength(0);

	await typeField(el, "plannedDate", "2027-01-04");
	expect(planWarningTexts(el).length).toBeGreaterThan(0);

	// Picking an otherwise open time on that closed day keeps the warning.
	await typeField(el, "plannedTime", "12:00");
	expect(planWarningTexts(el).length).toBeGreaterThan(0);

	// The warning never blocks saving.
	submit(el);
	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2027, 0, 4, 12, 0),
	);
});

test("el bloque de cuándo quieres ir aparece debajo del horario, con Día y Hora visibles y opcionales", async () => {
	const { el, repository } = await mount(storedEvent());

	const hoursSection = el.shadowRoot?.querySelector<HTMLElement>(
		'details[data-field="hours"]',
	);
	const plan = planFieldset(el);
	expect(hoursSection).not.toBeNull();
	expect(plan).not.toBeNull();
	if (!hoursSection || !plan) return;

	const position = hoursSection.compareDocumentPosition(plan);
	expect(position & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

	const day = field(el, "plannedDate");
	const time = field(el, "plannedTime");
	expect(day).not.toBeNull();
	expect(time).not.toBeNull();
	if (day) expect(isVisible(day)).toBe(true);
	if (time) expect(isVisible(time)).toBe(true);

	// Both are optional: submitting without them saves without a plan.
	submit(el);
	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));
	expect(repository.calls[0]?.values.plannedAt).toBeUndefined();
	expect(repository.calls[0]?.values.plannedDurationMin).toBeUndefined();
});

test("elegir un día sin turno abierto avisa junto al campo y el aviso desaparece al cambiar a un día abierto", async () => {
	const { el } = await mount(
		storedEvent({
			shifts: [SAMPLE_SHIFT],
		}),
	);

	// Tuesday Jan 5 2027 has no shift (open only Mon/Wed/Fri).
	await typeField(el, "plannedDate", "2027-01-05");
	expect(planWarningTexts(el).length).toBeGreaterThan(0);

	// Switching to Wednesday Jan 6 2027 (open day) clears the warning.
	await typeField(el, "plannedDate", "2027-01-06");
	expect(planWarningTexts(el)).toHaveLength(0);

	// Picking an open time on Wednesday keeps it clear.
	await typeField(el, "plannedTime", "12:00");
	expect(planWarningTexts(el)).toHaveLength(0);
});

test("elegir una hora fuera del horario en un día abierto avisa junto al campo y no impide guardar", async () => {
	const { el, repository } = await mount(
		storedEvent({
			shifts: [SAMPLE_SHIFT],
		}),
	);

	// Wednesday Jan 6 2027 is open 10:00–14:00.
	await typeField(el, "plannedDate", "2027-01-06");
	expect(planWarningTexts(el)).toHaveLength(0);

	// 18:00 is outside 10:00–14:00.
	await typeField(el, "plannedTime", "18:00");
	expect(planWarningTexts(el).length).toBeGreaterThan(0);

	submit(el);
	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2027, 0, 6, 18, 0),
	);
});

test("añadir un día cerrado en el horario del editor avisa al instante si el plan cae ese día", async () => {
	const { el } = await mount(
		storedEvent({
			shifts: [SAMPLE_SHIFT],
			plannedAt: new Date(2027, 0, 6, 12, 0),
		}),
	);

	// Wednesday Jan 6 2027 at 12:00 is open initially.
	expect(planWarningTexts(el)).toHaveLength(0);

	const hoursDetails = el.shadowRoot?.querySelector<HTMLDetailsElement>(
		'details[data-field="hours"]',
	);
	expect(hoursDetails).not.toBeNull();
	if (hoursDetails && !hoursDetails.open) {
		hoursDetails.querySelector("summary")?.click();
		await settle(el);
	}

	const addClosedButton = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-add-closed-day]",
	);
	expect(addClosedButton).not.toBeNull();
	addClosedButton?.click();
	await settle(el);

	await typeField(el, "closedDay", "2027-01-06");
	const confirmButton = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			"[data-closed-day] wa-button",
		) ?? []),
	].find((button) => /^add$/i.test(normalizedText(button)));
	confirmButton?.click();
	await settle(el);

	expect(planWarningTexts(el).length).toBeGreaterThan(0);
});

test("sin horarios configurados no se muestra aviso al elegir día u hora", async () => {
	const { el } = await mount(storedEvent());

	await typeField(el, "plannedDate", "2027-01-06");
	await typeField(el, "plannedTime", "12:00");

	expect(planWarningTexts(el)).toHaveLength(0);
});

test("la duración va dentro de Más opciones plegado al abrir, se entiende sin explicación previa y se guarda", async () => {
	const { el, repository } = await mount(storedEvent());

	const duration = field(el, "plannedDurationMin");
	expect(duration).not.toBeNull();
	if (!duration) return;

	const details = duration.closest("details");
	expect(details).not.toBeNull();
	if (!details) return;

	expect(details.open).toBe(false);
	expect(isVisible(duration)).toBe(false);

	const summary = details.querySelector("summary");
	expect(normalizedText(summary)).toMatch(/more options/i);

	summary?.click();
	await settle(el);

	expect(details.open).toBe(true);
	expect(isVisible(duration)).toBe(true);

	const label = duration.getAttribute("label")?.trim() ?? "";
	const hint = duration.getAttribute("hint")?.trim() ?? "";
	const combined = `${label} ${hint}`.trim();
	expect(label.length).toBeGreaterThan(0);
	expect(combined).not.toMatch(/plannedDurationMin|\bevent\b/i);
	expect(combined).toMatch(/min|duration|long|stay|hour/i);

	await typeField(el, "plannedDate", "2027-01-06");
	await typeField(el, "plannedTime", "11:00");
	await typeField(el, "plannedDurationMin", "45");

	submit(el);
	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2027, 0, 6, 11, 0),
	);
	expect(repository.calls[0]?.values.plannedDurationMin).toBe(45);
});
