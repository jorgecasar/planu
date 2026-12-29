/**
 * Unit tests for HU-1043: editing opening hour shifts and closed days in
 * `planu-event-editor` for period events (`window` or multi-day without `kind`).
 *
 * Expected DOM contract inside `planu-event-editor`'s shadow root:
 * - Hours container: `[data-hours]` (or `details[data-field="hours"]` or a
 *   `fieldset` whose legend mentions opening hours). Rendered only for
 *   multi-day period events (`kind !== "multiDay"`). If rendered inside a
 *   `<details>`, it starts open when the event or draft already has shifts or
 *   closed days.
 * - Add shift button: `[data-add-shift]` (or a button matching "Add shift").
 *   Disabled or omitted once 10 shifts exist (ADR 0041 cap).
 * - Each shift row: `[data-shift]` containing:
 *   - start date (`type="date"`): `[data-shift-start]` or `[name="shiftStartDate"]`
 *   - end date (`type="date"`): `[data-shift-end]` or `[name="shiftEndDate"]`
 *   - 7 weekday checkboxes (`input[type="checkbox"]` or `wa-checkbox`) with
 *     `value="0"`..`"6"` (`Date.getDay()`, 0 = Sunday)
 *   - opening time (`type="time"`): `[data-shift-opens]` or `[name="shiftOpens"]`
 *   - closing time (`type="time"`): `[data-shift-closes]` or `[name="shiftCloses"]`
 *   - remove button: `[data-remove-shift]` (or a button matching "Remove shift")
 * - Add closed day button: `[data-add-closed-day]` (or a button matching
 *   "Add closed day"). Disabled or omitted once 100 closed days exist (ADR 0041).
 * - Each closed day row: `[data-closed-day]` containing:
 *   - date input (`type="date"`): `[data-closed-day-date]`, `[name="closedDay"]`,
 *     or the `type="date"` input inside `[data-closed-day]`
 *   - remove button: `[data-remove-closed-day]` (or a button matching "Remove")
 */

import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import axe from "axe-core";
import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import { toInputDate } from "../../domain/format-dates.js";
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
	checked?: boolean;
	disabled?: boolean;
	validity?: ValidityState;
	validationMessage?: string;
	updateComplete?: Promise<unknown>;
};

afterEach(() => {
	document.body.replaceChildren();
});

function fakeRepository() {
	const calls: { values: PlanuEvent; ownerUid?: string; id?: string }[] = [];
	return {
		calls,
		create: async (values: PlanuEvent, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
		update: async (id: string, values: PlanuEvent) => {
			calls.push({ values, id });
		},
	};
}

const SAMPLE_SHIFT: Shift = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 0, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
};

const AFTERNOON_SHIFT: Shift = {
	startDate: new Date(2027, 0, 5),
	endDate: new Date(2027, 0, 14),
	weekdays: [2, 4],
	opens: "17:00",
	closes: "20:30",
};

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
		"wa-input, wa-button, wa-checkbox, wa-radio, wa-radio-group, wa-tag",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(setup: (el: PlanuEventEditor) => void) {
	const repository = fakeRepository();
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = repository;
	internals["user"] = { uid: "abc" };
	setup(el);
	el.open = true;
	document.body.append(el);
	await settle(el);
	return { el, repository };
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function hoursSection(el: PlanuEventEditor): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;
	return (
		root.querySelector<HTMLElement>(
			'[data-hours], details[data-field="hours"], details[data-field="shifts"]',
		) ??
		[...root.querySelectorAll<HTMLElement>("fieldset")].find((fieldset) =>
			/opening hours|horario/i.test(
				normalizedText(fieldset.querySelector(":scope > legend")),
			),
		) ??
		null
	);
}

async function openHours(el: PlanuEventEditor): Promise<HTMLElement | null> {
	const section = hoursSection(el);
	if (!section) return null;
	const details =
		section instanceof HTMLDetailsElement
			? section
			: section.closest("details");
	if (details && !details.open) {
		details.querySelector("summary")?.click();
		await settle(el);
	}
	return hoursSection(el);
}

function addShiftButton(el: PlanuEventEditor): FieldControl | null {
	const section = hoursSection(el);
	if (!section) return null;
	return (
		section.querySelector<FieldControl>("[data-add-shift]") ??
		[...section.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) =>
				/add (?:opening )?hours|add shift|a[ñn]adir (?:horario|turno)/i.test(
					normalizedText(button),
				),
		) ??
		null
	);
}

function addClosedDayButton(el: PlanuEventEditor): FieldControl | null {
	const section = hoursSection(el);
	if (!section) return null;
	return (
		section.querySelector<FieldControl>("[data-add-closed-day]") ??
		[...section.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) =>
				/add clos(?:ed|ing) day|a[ñn]adir d[ií]a/i.test(normalizedText(button)),
		) ??
		null
	);
}

function shiftRows(el: PlanuEventEditor): HTMLElement[] {
	const section = hoursSection(el);
	if (!section) return [];
	return [...section.querySelectorAll<HTMLElement>("[data-shift]")];
}

function closedDayRows(el: PlanuEventEditor): HTMLElement[] {
	const section = hoursSection(el);
	if (!section) return [];
	return [...section.querySelectorAll<HTMLElement>("[data-closed-day]")];
}

type ShiftFieldRole = "startDate" | "endDate" | "opens" | "closes";

const SHIFT_FIELD_SELECTORS: Record<ShiftFieldRole, string> = {
	startDate: '[data-shift-start], [name="shiftStartDate"]',
	endDate: '[data-shift-end], [name="shiftEndDate"]',
	opens: '[data-shift-opens], [name="shiftOpens"]',
	closes: '[data-shift-closes], [name="shiftCloses"]',
};

function shiftField(
	row: HTMLElement,
	role: ShiftFieldRole,
): FieldControl | null {
	return row.querySelector<FieldControl>(SHIFT_FIELD_SELECTORS[role]);
}

function weekdayCheckboxes(row: HTMLElement): FieldControl[] {
	return [
		...row.querySelectorAll<FieldControl>(
			'input[type="checkbox"], wa-checkbox',
		),
	];
}

function weekdayCheckbox(row: HTMLElement, day: number): FieldControl | null {
	return (
		weekdayCheckboxes(row).find(
			(control) =>
				control.getAttribute("value") === String(day) ||
				control.value === String(day),
		) ?? null
	);
}

function isChecked(control: FieldControl): boolean {
	if (control instanceof HTMLInputElement) return control.checked;
	return (
		Boolean(control.checked) || control.getAttribute("aria-checked") === "true"
	);
}

async function setChecked(
	el: PlanuEventEditor,
	control: FieldControl,
	want: boolean,
): Promise<void> {
	if (isChecked(control) === want) return;
	const inner = control.shadowRoot?.querySelector<HTMLInputElement>(
		'input[type="checkbox"]',
	);
	(inner ?? control).click();
	await control.updateComplete;
	await Promise.resolve();
	await settle(el);
}

async function setControlValue(
	el: PlanuEventEditor,
	control: FieldControl,
	value: string,
): Promise<void> {
	control.value = value;
	control.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	control.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await settle(el);
}

async function setNamedField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const control = el.shadowRoot?.querySelector<FieldControl>(
		`[name="${name}"]`,
	);
	if (!control) throw new Error(`Field "${name}" is not in the DOM`);
	await setControlValue(el, control, value);
}

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = el.shadowRoot?.querySelector<FieldControl>(
		'wa-input[name="title"]',
	);
	await host?.updateComplete;
	const inner = host?.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("Title field is not in the DOM");
	inner.value = value;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await settle(el);
}

async function fillShift(
	el: PlanuEventEditor,
	row: HTMLElement,
	values: {
		startDate: string;
		endDate: string;
		weekdays: readonly number[];
		opens: string;
		closes: string;
	},
): Promise<void> {
	const start = shiftField(row, "startDate");
	const end = shiftField(row, "endDate");
	const opens = shiftField(row, "opens");
	const closes = shiftField(row, "closes");
	if (!start || !end || !opens || !closes) {
		throw new Error("Shift row is missing date or time controls");
	}
	await setControlValue(el, start, values.startDate);
	await setControlValue(el, end, values.endDate);
	await setControlValue(el, opens, values.opens);
	await setControlValue(el, closes, values.closes);
	for (let day = 0; day <= 6; day += 1) {
		const box = weekdayCheckbox(row, day);
		if (!box) throw new Error(`Weekday checkbox ${day} is missing`);
		await setChecked(el, box, values.weekdays.includes(day));
	}
}

function readShiftRow(row: HTMLElement) {
	const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((day) => {
		const box = weekdayCheckbox(row, day);
		return box !== null && isChecked(box);
	});
	return {
		startDate: String(shiftField(row, "startDate")?.value ?? ""),
		endDate: String(shiftField(row, "endDate")?.value ?? ""),
		weekdays,
		opens: String(shiftField(row, "opens")?.value ?? ""),
		closes: String(shiftField(row, "closes")?.value ?? ""),
	};
}

function changeShiftButton(row: HTMLElement): FieldControl | null {
	return (
		row.querySelector<FieldControl>("[data-edit-shift]") ??
		[...row.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) =>
				/\b(change|cambiar)\b/i.test(
					`${normalizedText(button)} ${button.getAttribute("aria-label") ?? ""}`,
				),
		) ??
		null
	);
}

async function revealShift(
	el: PlanuEventEditor,
	index: number,
): Promise<HTMLElement | undefined> {
	const row = shiftRows(el)[index];
	if (!row) return undefined;
	if (shiftField(row, "startDate")) return row;
	const edit = changeShiftButton(row);
	if (edit) {
		edit.click();
		await settle(el);
	}
	return shiftRows(el)[index];
}

function removeShiftButton(row: HTMLElement): FieldControl | null {
	return (
		row.querySelector<FieldControl>("[data-remove-shift]") ??
		[...row.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) =>
				/remove|quitar/i.test(
					`${normalizedText(button)} ${button.getAttribute("aria-label") ?? ""}`,
				),
		) ??
		null
	);
}

function removeClosedDayButton(row: HTMLElement): FieldControl | null {
	const explicit = row.querySelector<FieldControl>("[data-remove-closed-day]");
	if (explicit) return explicit;
	const tag =
		row.tagName === "WA-TAG"
			? (row as FieldControl)
			: row.querySelector<FieldControl>("wa-tag");
	const tagRemove = tag?.shadowRoot?.querySelector<FieldControl>(
		'[part="remove-button"], wa-button, button',
	);
	if (tagRemove) return tagRemove;
	return (
		[...row.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) =>
				/remove|quitar/i.test(
					`${normalizedText(button)} ${button.getAttribute("aria-label") ?? ""}`,
				),
		) ?? null
	);
}

async function chooseKind(
	el: PlanuEventEditor,
	value: "multiDay" | "window",
): Promise<void> {
	const radio = el.shadowRoot?.querySelector<FieldControl>(
		`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
	);
	if (!radio) throw new Error("Kind question is not shown");
	radio.click();
	await radio.closest<FieldControl>("wa-radio-group")?.updateComplete;
	await Promise.resolve();
	await settle(el);
}

async function submit(el: PlanuEventEditor): Promise<void> {
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	await new Promise((resolve) => setTimeout(resolve, 100));
	await settle(el);
}

function shownError(el: PlanuEventEditor): string {
	const alert = el.shadowRoot
		?.querySelector('[role="alert"]')
		?.textContent?.trim();
	if (alert) return alert;
	const invalid = [
		...(el.shadowRoot?.querySelectorAll<FieldControl>("wa-input, input") ?? []),
	].find((node) => node.validity?.valid === false);
	return invalid?.validationMessage ?? "";
}

function isDisabled(button: FieldControl | null): boolean {
	if (!button) return true;
	return Boolean(button.disabled) || button.hasAttribute("disabled");
}

function accessibleName(root: ShadowRoot, node: Element): string {
	const ariaLabel = node.getAttribute("aria-label")?.trim();
	if (ariaLabel) return ariaLabel;
	const labelAttr = node.getAttribute("label")?.trim();
	if (labelAttr) return labelAttr;
	const labelledBy = node.getAttribute("aria-labelledby")?.trim();
	if (labelledBy) {
		const text = labelledBy
			.split(/\s+/)
			.map((id) => normalizedText(root.getElementById(id)))
			.filter(Boolean)
			.join(" ");
		if (text) return text;
	}
	if (node instanceof HTMLInputElement) {
		const fromLabels = [...(node.labels ?? [])]
			.map(normalizedText)
			.filter(Boolean)
			.join(" ");
		if (fromLabels) return fromLabels;
		const wrapped = normalizedText(node.closest("label"));
		if (wrapped) return wrapped;
	}
	return normalizedText(node);
}

function serializeSavedShifts(shifts: PlanuEvent["shifts"]) {
	return (shifts ?? []).map((shift) => ({
		startDate: toInputDate(shift.startDate),
		endDate: toInputDate(shift.endDate),
		weekdays: [...shift.weekdays].sort((a, b) => a - b),
		opens: shift.opens,
		closes: shift.closes,
	}));
}

function serializeSavedClosedDays(closedDays: PlanuEvent["closedDays"]) {
	return (closedDays ?? []).map((day) => toInputDate(day));
}

// --- Visibility & event kind -------------------------------------------------

test("en un evento window de varios días se ofrece editar turnos y días cerrados", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({ kind: "window" });
	});

	const section = await openHours(el);
	expect(section).not.toBeNull();
	expect(addShiftButton(el)).not.toBeNull();
	expect(addClosedDayButton(el)).not.toBeNull();
});

test("un evento de varios días sin kind se trata como periodo y ofrece editar horarios", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({ kind: undefined });
	});

	const section = await openHours(el);
	expect(section).not.toBeNull();
	expect(addShiftButton(el)).not.toBeNull();
	expect(addClosedDayButton(el)).not.toBeNull();
});

test("en eventos multiDay, de un solo día o sin periodo no se ofrecen horarios", async () => {
	const multiDay = await mount((editor) => {
		editor.event = storedEvent({ kind: "multiDay" });
	});
	const singleDay = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2027, 0, 4),
			endDate: new Date(2027, 0, 4),
			kind: undefined,
		});
	});
	const undated = await mount(() => {});

	expect(hoursSection(multiDay.el)).toBeNull();
	expect(hoursSection(singleDay.el)).toBeNull();
	expect(hoursSection(undated.el)).toBeNull();
});

test("al elegir periodo en un alta nueva aparecen los horarios y volver a un día los oculta", async () => {
	const { el } = await mount(() => {});

	expect(hoursSection(el)).toBeNull();

	await fillTitle(el, "Photo fair");
	await setNamedField(el, "startDate", "2027-01-04");
	expect(hoursSection(el)).toBeNull();
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();

	await chooseKind(el, "window");
	await setNamedField(el, "endDate", "2027-01-10");
	expect(hoursSection(el)).not.toBeNull();

	const oneDayRadio = el.shadowRoot?.querySelector<FieldControl>(
		'wa-radio[value="single"], input[type="radio"][value="single"]',
	);
	oneDayRadio?.click();
	await oneDayRadio?.closest<FieldControl>("wa-radio-group")?.updateComplete;
	await Promise.resolve();
	await settle(el);
	expect(hoursSection(el)).toBeNull();
});

// --- Shifts: add, edit, remove, save -----------------------------------------

test("en un evento periodo nuevo se añaden varios turnos y se guardan al crear", async () => {
	const { el, repository } = await mount(() => {});

	await fillTitle(el, "Design festival");
	await chooseKind(el, "window");
	await setNamedField(el, "startDate", "2027-01-04");
	await setNamedField(el, "endDate", "2027-01-15");
	await openHours(el);

	const addShift = addShiftButton(el);
	expect(addShift).not.toBeNull();
	if (!addShift) return;

	addShift.click();
	await settle(el);
	addShift.click();
	await settle(el);

	const rows = shiftRows(el);
	expect(rows).toHaveLength(2);
	const [first, second] = rows;
	if (!first || !second) return;

	await fillShift(el, first, {
		startDate: "2027-01-04",
		endDate: "2027-01-15",
		weekdays: [1, 3, 5],
		opens: "10:00",
		closes: "14:00",
	});
	await fillShift(el, second, {
		startDate: "2027-01-05",
		endDate: "2027-01-14",
		weekdays: [2, 4],
		opens: "17:00",
		closes: "20:30",
	});

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(serializeSavedShifts(repository.calls[0]?.values.shifts)).toEqual([
		{
			startDate: "2027-01-04",
			endDate: "2027-01-15",
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		},
		{
			startDate: "2027-01-05",
			endDate: "2027-01-14",
			weekdays: [2, 4],
			opens: "17:00",
			closes: "20:30",
		},
	]);
});

test("al editar un evento con turnos y días cerrados los muestra y los conserva al guardar", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	const rows = shiftRows(el);
	const closed = closedDayRows(el);
	expect(rows).toHaveLength(1);
	expect(closed).toHaveLength(1);
	if (!rows[0] || !closed[0]) return;

	const expanded = await revealShift(el, 0);
	expect(expanded).toBeDefined();
	if (!expanded) return;

	expect(readShiftRow(expanded)).toEqual({
		startDate: "2027-01-04",
		endDate: "2027-01-15",
		weekdays: [1, 3, 5],
		opens: "10:00",
		closes: "14:00",
	});
	expect(normalizedText(closed[0])).toMatch(
		/\b(?:Jan|January)\s+0?6\b|\b0?6\s+(?:Jan|January)\b/i,
	);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.id).toBe("e1");
	expect(serializeSavedShifts(repository.calls[0]?.values.shifts)).toEqual([
		{
			startDate: "2027-01-04",
			endDate: "2027-01-15",
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		},
	]);
	expect(
		serializeSavedClosedDays(repository.calls[0]?.values.closedDays),
	).toEqual(["2027-01-06"]);
});

test("se puede editar un turno existente, quitar otro y guardar los cambios", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [SAMPLE_SHIFT, AFTERNOON_SHIFT],
		});
	});

	const initialRows = shiftRows(el);
	expect(initialRows).toHaveLength(2);

	const first = await revealShift(el, 0);
	expect(first).toBeDefined();
	if (!first) return;

	const removeFirst = removeShiftButton(first);
	expect(removeFirst).not.toBeNull();
	if (!removeFirst) return;
	removeFirst.click();
	await settle(el);

	const remaining = shiftRows(el);
	expect(remaining).toHaveLength(1);

	const secondExpanded = await revealShift(el, 0);
	expect(secondExpanded).toBeDefined();
	if (!secondExpanded) return;

	await fillShift(el, secondExpanded, {
		startDate: "2027-01-05",
		endDate: "2027-01-14",
		weekdays: [2, 4, 6],
		opens: "16:30",
		closes: "21:00",
	});

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(serializeSavedShifts(repository.calls[0]?.values.shifts)).toEqual([
		{
			startDate: "2027-01-05",
			endDate: "2027-01-14",
			weekdays: [2, 4, 6],
			opens: "16:30",
			closes: "21:00",
		},
	]);
});

test("quitar todos los turnos guarda sin turnos", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({ shifts: [SAMPLE_SHIFT] });
	});

	const row = await revealShift(el, 0);
	expect(row).toBeDefined();
	if (!row) return;

	const remove = removeShiftButton(row);
	expect(remove).not.toBeNull();
	if (!remove) return;
	remove.click();
	await settle(el);

	expect(shiftRows(el)).toHaveLength(0);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.shifts ?? []).toEqual([]);
});

// --- Closed days: add, edit, remove, save ------------------------------------

test("se añaden y quitan días cerrados y se guardan al actualizar", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	const addClosed = addClosedDayButton(el);
	expect(addClosed).not.toBeNull();
	if (!addClosed) return;

	addClosed.click();
	await settle(el);

	const section = hoursSection(el);
	const secondInput =
		section?.querySelector<FieldControl>(
			'[data-closed-day-date], [name="closedDay"], wa-input[type="date"], input[type="date"]',
		) ?? null;
	expect(secondInput).not.toBeNull();
	if (!secondInput) return;
	await setControlValue(el, secondInput, "2027-01-11");

	const picker = secondInput.closest("[data-closed-day], .wa-cluster, div");
	const confirmBtn = [
		...(picker?.querySelectorAll<FieldControl>("wa-button, button") ?? []),
	].find(
		(button) =>
			button !== addClosed &&
			!button.hasAttribute("data-add-closed-day") &&
			!button.hasAttribute("data-add-shift") &&
			!button.hasAttribute("data-remove-closed-day") &&
			!/remove|cancel|quitar|cancelar/i.test(normalizedText(button)),
	);
	if (confirmBtn) {
		confirmBtn.click();
		await settle(el);
	}

	const rows = closedDayRows(el);
	expect(rows).toHaveLength(2);
	const [first] = rows;
	if (!first) return;

	const removeFirst = removeClosedDayButton(first);
	expect(removeFirst).not.toBeNull();
	if (!removeFirst) return;
	removeFirst.click();
	await settle(el);

	expect(closedDayRows(el)).toHaveLength(1);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(
		serializeSavedClosedDays(repository.calls[0]?.values.closedDays),
	).toEqual(["2027-01-11"]);
});

test("quitar todos los días cerrados guarda sin días cerrados", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({ closedDays: [new Date(2027, 0, 6)] });
	});

	const [row] = closedDayRows(el);
	expect(row).toBeDefined();
	if (!row) return;

	const remove = removeClosedDayButton(row);
	expect(remove).not.toBeNull();
	if (!remove) return;
	remove.click();
	await settle(el);

	expect(closedDayRows(el)).toHaveLength(0);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.closedDays ?? []).toEqual([]);
});

// --- Draft, event switch, and switching to multiDay --------------------------

test("un borrador con turnos y días cerrados los prerrellena y los guarda", async () => {
	const { el, repository } = await mount((editor) => {
		editor.draft = {
			title: "Museum show",
			startDate: new Date(2027, 0, 4),
			endDate: new Date(2027, 0, 15),
			allDay: true,
			kind: "window",
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		};
	});

	expect(shiftRows(el)).toHaveLength(1);
	expect(closedDayRows(el)).toHaveLength(1);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(serializeSavedShifts(repository.calls[0]?.values.shifts)).toEqual([
		{
			startDate: "2027-01-04",
			endDate: "2027-01-15",
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		},
	]);
	expect(
		serializeSavedClosedDays(repository.calls[0]?.values.closedDays),
	).toEqual(["2027-01-06"]);
});

test("cambiar a multiDay oculta y borra los turnos y días cerrados (ADR 0041)", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	expect(shiftRows(el)).toHaveLength(1);
	expect(closedDayRows(el)).toHaveLength(1);

	await chooseKind(el, "multiDay");
	expect(hoursSection(el)).toBeNull();

	// Switching back to window starts clean: hours were dropped, not merely hidden.
	await chooseKind(el, "window");
	await openHours(el);
	expect(shiftRows(el)).toHaveLength(0);
	expect(closedDayRows(el)).toHaveLength(0);

	await chooseKind(el, "multiDay");
	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.kind).toBe("multiDay");
	expect(repository.calls[0]?.values.shifts).toBeUndefined();
	expect(repository.calls[0]?.values.closedDays).toBeUndefined();
});

test("cambiar a otro evento reinicia los turnos y días cerrados sin arrastrar los del anterior", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({
			id: "e1",
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	expect(shiftRows(el)).toHaveLength(1);
	expect(closedDayRows(el)).toHaveLength(1);

	el.event = storedEvent({
		id: "e2",
		shifts: undefined,
		closedDays: undefined,
	});
	await settle(el);
	await openHours(el);

	expect(shiftRows(el)).toHaveLength(0);
	expect(closedDayRows(el)).toHaveLength(0);
});

// --- Validation and ADR 0041 caps --------------------------------------------

test.each([
	[
		"sin días de la semana",
		{
			startDate: "2027-01-04",
			endDate: "2027-01-15",
			weekdays: [],
			opens: "10:00",
			closes: "14:00",
		},
	],
	[
		"con cierre anterior o igual a la apertura",
		{
			startDate: "2027-01-04",
			endDate: "2027-01-15",
			weekdays: [1],
			opens: "14:00",
			closes: "10:00",
		},
	],
	[
		"con fecha de fin anterior a la de inicio",
		{
			startDate: "2027-01-15",
			endDate: "2027-01-04",
			weekdays: [1],
			opens: "10:00",
			closes: "14:00",
		},
	],
])("un turno %s muestra error y no guarda", async (_label, invalidShift) => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent();
	});

	await openHours(el);
	const addShift = addShiftButton(el);
	expect(addShift).not.toBeNull();
	if (!addShift) return;

	addShift.click();
	await settle(el);

	const [row] = shiftRows(el);
	expect(row).toBeDefined();
	if (!row) return;

	await fillShift(el, row, invalidShift);
	await submit(el);

	expect(shownError(el)).not.toBe("");
	expect(repository.calls).toHaveLength(0);
});

test("con 10 turnos no permite añadir más (tope del ADR 0041)", async () => {
	const tenShifts = Array.from({ length: 10 }, () => ({ ...SAMPLE_SHIFT }));
	const { el } = await mount((editor) => {
		editor.event = storedEvent({ shifts: tenShifts });
	});

	expect(shiftRows(el)).toHaveLength(10);
	expect(isDisabled(addShiftButton(el))).toBe(true);
});

test("con 100 días cerrados no permite añadir más (tope del ADR 0041)", async () => {
	const hundredDays = Array.from(
		{ length: 100 },
		(_, index) => new Date(2027, 0, 1 + index),
	);
	const { el } = await mount((editor) => {
		editor.event = storedEvent({ closedDays: hundredDays });
	});

	expect(closedDayRows(el)).toHaveLength(100);
	expect(isDisabled(addClosedDayButton(el))).toBe(true);
});

// --- Unsaved changes guard ---------------------------------------------------

test("añadir o quitar un turno o día cerrado marca el formulario con cambios sin guardar", async () => {
	const added = await mount((editor) => {
		editor.event = storedEvent();
	});

	await openHours(added.el);
	const addShift = addShiftButton(added.el);
	expect(addShift).not.toBeNull();
	if (!addShift) return;

	addShift.click();
	await settle(added.el);

	const unloadAfterAdd = new Event("beforeunload", { cancelable: true });
	window.dispatchEvent(unloadAfterAdd);
	expect(unloadAfterAdd.defaultPrevented).toBe(true);
	added.el.remove();

	const removed = await mount((editor) => {
		editor.event = storedEvent({ closedDays: [new Date(2027, 0, 6)] });
	});
	const [closedRow] = closedDayRows(removed.el);
	expect(closedRow).toBeDefined();
	if (!closedRow) return;

	const removeClosed = removeClosedDayButton(closedRow);
	expect(removeClosed).not.toBeNull();
	if (!removeClosed) return;

	removeClosed.click();
	await settle(removed.el);

	const unloadAfterRemove = new Event("beforeunload", { cancelable: true });
	window.dispatchEvent(unloadAfterRemove);
	expect(unloadAfterRemove.defaultPrevented).toBe(true);
});

// --- Accessibility -----------------------------------------------------------

test("todos los controles de horarios tienen nombre accesible y la sección pasa axe WCAG 2.1 AA", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	const root = el.shadowRoot;
	const section = await openHours(el);
	expect(root).not.toBeNull();
	expect(section).not.toBeNull();
	if (!root || !section) return;

	const shiftRow = await revealShift(el, 0);
	const [closedRow] = closedDayRows(el);
	expect(shiftRow).toBeDefined();
	expect(closedRow).toBeDefined();
	if (!shiftRow || !closedRow) return;

	const controlsToName = [
		shiftField(shiftRow, "startDate"),
		shiftField(shiftRow, "endDate"),
		shiftField(shiftRow, "opens"),
		shiftField(shiftRow, "closes"),
		...weekdayCheckboxes(shiftRow),
		removeShiftButton(shiftRow),
		addShiftButton(el),
		removeClosedDayButton(closedRow),
		addClosedDayButton(el),
	];

	expect(controlsToName.every((control) => control !== null)).toBe(true);
	expect(weekdayCheckboxes(shiftRow)).toHaveLength(7);
	expect(
		controlsToName.map((control) =>
			control ? accessibleName(root, control) : "",
		),
	).not.toContain("");

	const results = await axe.run(section, {
		runOnly: {
			type: "tag",
			values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		},
	});

	expect(results.violations.map((violation) => violation.id)).toEqual([]);
	expect(results.passes.length).toBeGreaterThan(0);
});
