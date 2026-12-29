import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { initLocale } from "../../i18n/localization.js";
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

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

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

function hoursSection(el: PlanuEventEditor): HTMLElement | null {
	const root = el.shadowRoot;
	if (!root) return null;
	return (
		root.querySelector<HTMLElement>(
			'[data-hours], details[data-field="hours"], details[data-field="shifts"]',
		) ??
		[...root.querySelectorAll<HTMLElement>("fieldset")].find((fieldset) =>
			/horario|opening hours/i.test(
				normalizedText(fieldset.querySelector(":scope > legend")),
			),
		) ??
		null
	);
}

test("en español, el editor traduce la sección, botones y etiquetas de turnos y días cerrados", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.draft = {
		title: "Exposición de invierno",
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		kind: "window",
		shifts: [
			{
				startDate: new Date(2027, 0, 4),
				endDate: new Date(2027, 0, 15),
				weekdays: [1, 3, 5],
				opens: "10:00",
				closes: "14:00",
			},
		],
		closedDays: [new Date(2027, 0, 6)],
	};
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	const root = el.shadowRoot;
	const section = hoursSection(el);
	expect(root).not.toBeNull();
	expect(section).not.toBeNull();
	if (!root || !section) return;

	const details =
		section instanceof HTMLDetailsElement
			? section
			: section.closest("details");
	if (details && !details.open) {
		details.querySelector("summary")?.click();
		await el.updateComplete;
	}

	const heading = normalizedText(
		details?.querySelector(":scope > summary") ??
			section.querySelector(":scope > legend, h3, h4"),
	);
	expect(heading).toMatch(/horario/i);
	expect(heading).not.toMatch(/opening hours/i);

	const buttonNames = [
		...section.querySelectorAll<FieldControl>("wa-button, button"),
	].map((button) => accessibleName(root, button));

	expect(buttonNames.some((name) => /a[ñn]adir.*horario/i.test(name))).toBe(
		true,
	);
	expect(buttonNames.some((name) => /cambiar/i.test(name))).toBe(true);
	expect(buttonNames.some((name) => /a[ñn]adir.*d[ií]a/i.test(name))).toBe(
		true,
	);
	expect(buttonNames.some((name) => /\bturnos?\b/i.test(name))).toBe(false);
	expect(
		buttonNames.some((name) =>
			/\b(add|remove|change|shift|closed day)\b/i.test(name),
		),
	).toBe(false);

	const shiftRow = section.querySelector<HTMLElement>("[data-shift]");
	const closedRow = section.querySelector<HTMLElement>("[data-closed-day]");
	expect(shiftRow).not.toBeNull();
	expect(closedRow).not.toBeNull();
	if (!shiftRow || !closedRow) return;

	expect(normalizedText(closedRow)).toMatch(
		/\b0?6(?:\s+de)?\s+(?:ene|enero)\b/i,
	);

	const changeButton =
		shiftRow.querySelector<FieldControl>("[data-edit-shift]") ??
		[...shiftRow.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) => /cambiar/i.test(accessibleName(root, button)),
		) ??
		null;
	expect(changeButton).not.toBeNull();
	changeButton?.click();
	await el.updateComplete;

	const expandedShift = section.querySelector<HTMLElement>("[data-shift]");
	expect(expandedShift).not.toBeNull();
	if (!expandedShift) return;

	const expandedButtons = [
		...expandedShift.querySelectorAll<FieldControl>("wa-button, button"),
	].map((button) => accessibleName(root, button));
	expect(expandedButtons.some((name) => /quitar|eliminar/i.test(name))).toBe(
		true,
	);
	expect(expandedButtons.some((name) => /\bturnos?\b/i.test(name))).toBe(false);

	const fieldNames = [
		expandedShift.querySelector('[data-shift-start], [name="shiftStartDate"]'),
		expandedShift.querySelector('[data-shift-end], [name="shiftEndDate"]'),
		expandedShift.querySelector('[data-shift-opens], [name="shiftOpens"]'),
		expandedShift.querySelector('[data-shift-closes], [name="shiftCloses"]'),
	].map((control) => (control ? accessibleName(root, control) : ""));

	expect(fieldNames).not.toContain("");
	expect(
		fieldNames.some((name) =>
			/\b(start|end|opens|closes|from|to|closed day)\b/i.test(name),
		),
	).toBe(false);

	const weekdayBoxes = [
		...expandedShift.querySelectorAll<FieldControl>(
			'input[type="checkbox"], wa-checkbox',
		),
	];
	const weekdayByValue = (day: number) => {
		const box = weekdayBoxes.find(
			(control) =>
				control.getAttribute("value") === String(day) ||
				control.value === String(day),
		);
		return box ? accessibleName(root, box) : "";
	};

	expect(weekdayByValue(0)).toMatch(/dom/i);
	expect(weekdayByValue(1)).toMatch(/lun/i);
	expect(weekdayByValue(2)).toMatch(/mar/i);
	expect(weekdayByValue(3)).toMatch(/mi[eé]/i);
	expect(weekdayByValue(4)).toMatch(/jue/i);
	expect(weekdayByValue(5)).toMatch(/vie/i);
	expect(weekdayByValue(6)).toMatch(/s[aá]b/i);
});
