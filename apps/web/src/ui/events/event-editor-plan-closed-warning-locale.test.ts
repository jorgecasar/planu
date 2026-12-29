/**
 * Spanish locale unit tests for HU-1174: exact closed-day warning copy,
 * "Más opciones" for duration, and "plan" copy without "evento".
 */

import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import type { Shift } from "../../domain/opening-hours.js";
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

/** Mon/Wed/Fri Jan 4–15 2027, 10:00–14:00. */
const SAMPLE_SHIFT: Shift = {
	startDate: new Date(2027, 0, 4),
	endDate: new Date(2027, 0, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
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
		"wa-input, wa-button, wa-callout",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(event: StoredEvent): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.event = event;
	el.open = true;
	document.body.append(el);
	await settle(el);
	return el;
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

function planWarningTexts(el: PlanuEventEditor): string[] {
	const container = field(el, "plannedDate")?.closest<HTMLElement>("fieldset");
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

test("en español, el aviso de día cerrado dice exactamente «Ese día está cerrado. Elige otro.»", async () => {
	const el = await mount(
		storedEvent({
			shifts: [SAMPLE_SHIFT],
			closedDays: [new Date(2027, 0, 4)],
		}),
	);

	// Explicitly closed day.
	await typeField(el, "plannedDate", "2027-01-04");
	expect(planWarningTexts(el).join(" ")).toContain(
		"Ese día está cerrado. Elige otro.",
	);

	// Day with no opening shift (Tuesday).
	await typeField(el, "plannedDate", "2027-01-05");
	expect(planWarningTexts(el).join(" ")).toContain(
		"Ese día está cerrado. Elige otro.",
	);
});

test("en español, la duración va en «Más opciones» y el texto usa «plan» sin «evento»", async () => {
	const el = await mount(storedEvent());

	const duration = field(el, "plannedDurationMin");
	expect(duration).not.toBeNull();
	if (!duration) return;

	const details = duration.closest("details");
	expect(details).not.toBeNull();
	if (!details) return;

	expect(normalizedText(details.querySelector("summary"))).toBe("Más opciones");

	details.querySelector("summary")?.click();
	await settle(el);

	const container = duration.closest("fieldset");
	const labels = [
		...(container?.querySelectorAll("wa-input, summary, legend") ?? []),
	]
		.map(
			(node) =>
				`${node.getAttribute("label") ?? ""} ${node.getAttribute("hint") ?? ""} ${normalizedText(node)}`,
		)
		.join(" ");

	expect(labels).not.toMatch(/\bevento\b/i);
	expect(labels).not.toMatch(/\b(More options|Duration|Day|Time)\b/);
});
