/**
 * Unit tests for HU-1173: readable opening hours without empty rows in
 * `planu-event-editor`.
 *
 * Contract:
 * - Each saved opening slot renders as a readable sentence (days + opening and
 *   closing times) with a "Change" button that reveals its editing fields.
 * - UI copy in the hours section never uses the word "shift".
 * - With no saved hours or closing days, only the buttons to add opening hours
 *   and a closing day appear — no empty fields and no "Remove" button.
 * - Saved closing days render as removable tags (`wa-tag[with-remove]`), not
 *   date inputs.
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
	withRemove?: boolean;
	updateComplete?: Promise<unknown>;
};

const MORNING_SHIFT: Shift = {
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
	return normalizedText(node);
}

function hoursSection(el: PlanuEventEditor): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			'[data-hours], details[data-field="hours"]',
		) ?? null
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

function addHoursButton(el: PlanuEventEditor): FieldControl | null {
	return (
		hoursSection(el)?.querySelector<FieldControl>("[data-add-shift]") ?? null
	);
}

function addClosedDayButton(el: PlanuEventEditor): FieldControl | null {
	return (
		hoursSection(el)?.querySelector<FieldControl>("[data-add-closed-day]") ??
		null
	);
}

function shiftItems(el: PlanuEventEditor): HTMLElement[] {
	return [
		...(hoursSection(el)?.querySelectorAll<HTMLElement>("[data-shift]") ?? []),
	];
}

function closedDayItems(el: PlanuEventEditor): HTMLElement[] {
	return [
		...(hoursSection(el)?.querySelectorAll<HTMLElement>("[data-closed-day]") ??
			[]),
	];
}

function changeButton(row: HTMLElement): FieldControl | null {
	return (
		row.querySelector<FieldControl>("[data-edit-shift]") ??
		[...row.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) => /\bchange\b/i.test(normalizedText(button)),
		) ??
		null
	);
}

function shiftInputs(row: HTMLElement): Element[] {
	return [
		...row.querySelectorAll(
			'wa-input, input[type="date"], input[type="time"], input[type="checkbox"], wa-checkbox',
		),
	];
}

function closedDayTag(node: HTMLElement): FieldControl | null {
	if (node.tagName === "WA-TAG") return node as FieldControl;
	return node.querySelector<FieldControl>("wa-tag");
}

function isRemovableTag(node: HTMLElement): boolean {
	const tag = closedDayTag(node);
	if (!tag) return false;
	return tag.hasAttribute("with-remove") || Boolean(tag.withRemove);
}

async function clickRemoveTag(
	el: PlanuEventEditor,
	node: HTMLElement,
): Promise<void> {
	const tag = closedDayTag(node);
	await tag?.updateComplete;
	const removeBtn =
		tag?.shadowRoot?.querySelector<HTMLElement>(
			'[part="remove-button"], wa-button, button',
		) ?? node.querySelector<HTMLElement>("[data-remove-closed-day]");
	if (!removeBtn) throw new Error("Removable tag button is not in the DOM");
	removeBtn.click();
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

async function submit(el: PlanuEventEditor): Promise<void> {
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	await new Promise((resolve) => setTimeout(resolve, 100));
	await settle(el);
}

function sectionTextAndLabels(el: PlanuEventEditor): string {
	const root = el.shadowRoot;
	const section = hoursSection(el);
	if (!root || !section) return "";
	const labels = [
		...section.querySelectorAll("wa-button, button, wa-input, legend, summary"),
	].map((node) => accessibleName(root, node));
	return `${normalizedText(section)} ${labels.join(" ")}`;
}

test("sin datos solo muestra botones para añadir horario y día que cierra, sin campos vacíos ni botón Quitar", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent();
	});

	const section = await openHours(el);
	expect(section).not.toBeNull();
	if (!section) return;

	const buttons = [
		...section.querySelectorAll<FieldControl>("wa-button, button"),
	];
	const buttonTexts = buttons.map((button) => normalizedText(button));

	expect(addHoursButton(el)).not.toBeNull();
	expect(addClosedDayButton(el)).not.toBeNull();
	expect(buttons).toHaveLength(2);
	expect(section.querySelectorAll("wa-input, input, fieldset")).toHaveLength(0);
	expect(shiftItems(el)).toHaveLength(0);
	expect(closedDayItems(el)).toHaveLength(0);
	expect(
		buttonTexts.some((text) => /\b(remove|delete|quitar)\b/i.test(text)),
	).toBe(false);
	expect(sectionTextAndLabels(el)).not.toMatch(/\bshifts?\b/i);
});

test("cada horario guardado se lee como frase con días y horas, ocultando sus campos hasta pulsar Change", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [MORNING_SHIFT, AFTERNOON_SHIFT],
		});
	});

	const items = shiftItems(el);
	expect(items).toHaveLength(2);
	const [first, second] = items;
	if (!first || !second) return;

	const firstText = normalizedText(first);
	expect(firstText).toMatch(/\bmon(?:day)?\b/i);
	expect(firstText).toMatch(/\bwed(?:nesday)?\b/i);
	expect(firstText).toMatch(/\bfri(?:day)?\b/i);
	expect(firstText).toMatch(/\b10:00(?:\s*AM)?\b/i);
	expect(firstText).toMatch(/\b(?:14:00|2:00\s*PM)\b/i);
	expect(shiftInputs(first)).toHaveLength(0);

	const secondText = normalizedText(second);
	expect(secondText).toMatch(/\btue(?:s|sday)?\b/i);
	expect(secondText).toMatch(/\bthu(?:r|rs|rsday)?\b/i);
	expect(secondText).toMatch(/\b(?:17:00|5:00\s*PM)\b/i);
	expect(secondText).toMatch(/\b(?:20:30|8:30\s*PM)\b/i);
	expect(shiftInputs(second)).toHaveLength(0);

	const changeFirst = changeButton(first);
	expect(changeFirst).not.toBeNull();
	if (!changeFirst) return;

	changeFirst.click();
	await settle(el);

	const updatedItems = shiftItems(el);
	expect(updatedItems).toHaveLength(2);
	if (!updatedItems[0] || !updatedItems[1]) return;

	expect(shiftInputs(updatedItems[0]).length).toBeGreaterThanOrEqual(11);
	expect(shiftInputs(updatedItems[1])).toHaveLength(0);
	expect(sectionTextAndLabels(el)).not.toMatch(/\bshifts?\b/i);
});

test("los textos de botones, campos y errores de horario nunca dicen la palabra shift", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent();
	});

	await openHours(el);
	const addBtn = addHoursButton(el);
	expect(addBtn).not.toBeNull();
	if (!addBtn) return;

	addBtn.click();
	await settle(el);

	expect(sectionTextAndLabels(el)).not.toMatch(/\bshifts?\b/i);

	// Submitting an empty added opening slot produces an error without the word "shift".
	await submit(el);
	const errorText =
		el.shadowRoot?.querySelector('[role="alert"]')?.textContent?.trim() ?? "";

	expect(errorText).not.toBe("");
	expect(errorText).not.toMatch(/\bshifts?\b/i);
	expect(repository.calls).toHaveLength(0);
});

test("los días cerrados guardados se muestran como etiquetas que se pueden quitar", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			closedDays: [new Date(2027, 0, 6), new Date(2027, 0, 11)],
		});
	});

	const section = hoursSection(el);
	expect(section).not.toBeNull();
	if (!section) return;

	// Saved closing days render as removable tags, never as raw date inputs.
	expect(
		section.querySelectorAll('wa-input[type="date"], input[type="date"]'),
	).toHaveLength(0);

	const tags = closedDayItems(el);
	expect(tags).toHaveLength(2);
	const [first, second] = tags;
	if (!first || !second) return;

	expect(isRemovableTag(first)).toBe(true);
	expect(isRemovableTag(second)).toBe(true);
	expect(normalizedText(first)).toMatch(
		/\b(?:Jan|January)\s+0?6\b|\b0?6\s+(?:Jan|January)\b/i,
	);
	expect(normalizedText(second)).toMatch(
		/\b(?:Jan|January)\s+11\b|\b11\s+(?:Jan|January)\b/i,
	);

	await clickRemoveTag(el, first);

	expect(closedDayItems(el)).toHaveLength(1);

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(
		(repository.calls[0]?.values.closedDays ?? []).map((day) =>
			toInputDate(day),
		),
	).toEqual(["2027-01-11"]);
});

test("añadir un día que cierra lo guarda y se puede editar un horario tras pulsar Change", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [MORNING_SHIFT],
		});
	});

	const [firstShift] = shiftItems(el);
	expect(firstShift).toBeDefined();
	if (!firstShift) return;

	const change = changeButton(firstShift);
	expect(change).not.toBeNull();
	if (!change) return;

	change.click();
	await settle(el);

	const opensInput = shiftItems(el)[0]?.querySelector<FieldControl>(
		'[data-shift-opens], [name="shiftOpens"]',
	);
	expect(opensInput).not.toBeNull();
	if (!opensInput) return;
	await setControlValue(el, opensInput, "09:30");

	const addClosed = addClosedDayButton(el);
	expect(addClosed).not.toBeNull();
	if (!addClosed) return;

	addClosed.click();
	await settle(el);

	const dateInput = hoursSection(el)?.querySelector<FieldControl>(
		'[data-closed-day-date], [name="closedDay"], wa-input[type="date"], input[type="date"]',
	);
	expect(dateInput).not.toBeNull();
	if (!dateInput) return;
	await setControlValue(el, dateInput, "2027-01-08");

	const picker = dateInput.closest("[data-closed-day], .wa-cluster, div");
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

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.shifts?.[0]?.opens).toBe("09:30");
	expect(
		(repository.calls[0]?.values.closedDays ?? []).map((day) =>
			toInputDate(day),
		),
	).toEqual(["2027-01-08"]);
});

test("la vista resumida con horarios guardados y etiquetas de días cerrados pasa axe WCAG 2.1 AA", async () => {
	const { el } = await mount((editor) => {
		editor.event = storedEvent({
			shifts: [MORNING_SHIFT],
			closedDays: [new Date(2027, 0, 6)],
		});
	});

	const section = await openHours(el);
	expect(section).not.toBeNull();
	if (!section) return;

	const results = await axe.run(section, {
		runOnly: {
			type: "tag",
			values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		},
	});

	expect(results.violations.map((violation) => violation.id)).toEqual([]);
	expect(results.passes.length).toBeGreaterThan(0);
});
