/**
 * Spanish locale unit tests for HU-1173: readable opening hours without empty
 * rows, without the word "turno", with "Cambiar" and removable closing day
 * tags.
 */

import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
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
	withRemove?: boolean;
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

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Exposición de invierno",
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
		"wa-input, wa-button, wa-checkbox, wa-tag",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function accessibleName(node: Element): string {
	const ariaLabel = node.getAttribute("aria-label")?.trim();
	if (ariaLabel) return ariaLabel;
	const labelAttr = node.getAttribute("label")?.trim();
	if (labelAttr) return labelAttr;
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

function sectionTextAndLabels(el: PlanuEventEditor): string {
	const section = hoursSection(el);
	if (!section) return "";
	const labels = [
		...section.querySelectorAll("wa-button, button, wa-input, legend, summary"),
	].map((node) => accessibleName(node));
	return `${normalizedText(section)} ${labels.join(" ")}`;
}

test("en español, sin datos solo hay botones para añadir horario y día que cierra, sin campos vacíos, sin Quitar y sin la palabra turno", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.event = storedEvent();
	el.open = true;
	document.body.append(el);
	await settle(el);

	const section = await openHours(el);
	expect(section).not.toBeNull();
	if (!section) return;

	const buttons = [
		...section.querySelectorAll<FieldControl>("wa-button, button"),
	];
	const buttonTexts = buttons.map((button) => normalizedText(button));

	expect(buttons).toHaveLength(2);
	expect(buttonTexts.some((text) => /a[ñn]adir.*horario/i.test(text))).toBe(
		true,
	);
	expect(buttonTexts.some((text) => /a[ñn]adir.*d[ií]a/i.test(text))).toBe(
		true,
	);
	expect(buttonTexts.some((text) => /quitar|eliminar/i.test(text))).toBe(false);
	expect(section.querySelectorAll("wa-input, input, fieldset")).toHaveLength(0);
	expect(sectionTextAndLabels(el)).not.toMatch(/\bturnos?\b/i);
	expect(sectionTextAndLabels(el)).not.toMatch(
		/\b(add|remove|change|shift|closed day|opening hours)\b/i,
	);
});

test("en español, cada horario guardado se lee como frase con botón Cambiar y sin la palabra turno, y los días cerrados son etiquetas quitables", async () => {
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
	await settle(el);

	const section = await openHours(el);
	expect(section).not.toBeNull();
	if (!section) return;

	const shiftItem = section.querySelector<HTMLElement>("[data-shift]");
	const closedItem = section.querySelector<HTMLElement>("[data-closed-day]");
	expect(shiftItem).not.toBeNull();
	expect(closedItem).not.toBeNull();
	if (!shiftItem || !closedItem) return;

	const shiftText = normalizedText(shiftItem);
	expect(shiftText).toMatch(/\blun(?:es)?\b/i);
	expect(shiftText).toMatch(/\bmi[eé](?:rc|rcoles)?(?![\p{L}\p{N}_])/iu);
	expect(shiftText).toMatch(/\bvie(?:rnes)?\b/i);
	expect(shiftText).toMatch(/\b10:00\b/);
	expect(shiftText).toMatch(/\b14:00\b/);
	expect(shiftItem.querySelectorAll("wa-input, input")).toHaveLength(0);

	const changeBtn =
		shiftItem.querySelector<FieldControl>("[data-edit-shift]") ??
		[...shiftItem.querySelectorAll<FieldControl>("wa-button, button")].find(
			(button) => /\bcambiar\b/i.test(normalizedText(button)),
		) ??
		null;
	expect(changeBtn).not.toBeNull();
	expect(normalizedText(changeBtn)).toMatch(/\bcambiar\b/i);

	const tag =
		closedItem.tagName === "WA-TAG"
			? (closedItem as FieldControl)
			: closedItem.querySelector<FieldControl>("wa-tag");
	expect(tag).not.toBeNull();
	expect(tag?.hasAttribute("with-remove") || Boolean(tag?.withRemove)).toBe(
		true,
	);
	expect(normalizedText(closedItem)).toMatch(
		/\b0?6(?:\s+de)?\s+(?:ene|enero)\b/i,
	);
	expect(sectionTextAndLabels(el)).not.toMatch(/\bturnos?\b/i);

	changeBtn?.click();
	await settle(el);

	expect(sectionTextAndLabels(el)).not.toMatch(/\bturnos?\b/i);
	expect(sectionTextAndLabels(el)).not.toMatch(
		/\b(add|remove|change|shift|closed day|opening hours)\b/i,
	);
});
