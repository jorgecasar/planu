import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { EventKind } from "../../domain/event-plan.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

document.documentElement.classList.add(
	"wa-theme-planu",
	"wa-palette-default",
	"wa-light",
);

type Updatable = HTMLElement & {
	checked?: boolean;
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

async function settleRadioGroup(container: HTMLElement): Promise<void> {
	if (!container.matches("wa-radio-group")) return;
	const group = container as Updatable;
	const radios = [...container.querySelectorAll<Updatable>("wa-radio")];
	await group.updateComplete;
	await Promise.all(radios.map((radio) => radio.updateComplete));
	await Promise.resolve();
	await Promise.all(radios.map((radio) => radio.updateComplete));
}

function questionLabel(root: ShadowRoot, container: HTMLElement): string {
	const direct =
		container.getAttribute("label")?.trim() ||
		normalizedText(container.querySelector('[slot="label"]')) ||
		container.getAttribute("aria-label")?.trim();
	if (direct) return direct;

	const labelledBy = container.getAttribute("aria-labelledby")?.trim();
	if (labelledBy) {
		const referenced = labelledBy
			.split(/\s+/)
			.map((id) => normalizedText(root.getElementById(id)))
			.filter(Boolean)
			.join(" ");
		if (referenced) return referenced;
	}

	const legend = normalizedText(
		container.closest("fieldset")?.querySelector(":scope > legend"),
	);
	if (legend && legend !== "Cuándo" && legend !== "When") return legend;
	return "";
}

function optionText(element: HTMLElement): string {
	if (element instanceof HTMLInputElement) {
		return (
			normalizedText(element.closest("label")) ||
			normalizedText(element.labels?.[0])
		);
	}
	return normalizedText(element);
}

function isChecked(element: HTMLElement): boolean {
	if (element instanceof HTMLInputElement) return element.checked;
	const radio = element as Updatable;
	return (
		Boolean(radio.checked) || radio.getAttribute("aria-checked") === "true"
	);
}

async function readSpanishKind(el: PlanuEventEditor): Promise<{
	question: string;
	oneDay: { label: string; checked: boolean };
	multiDay: { label: string; checked: boolean };
	window: { label: string; checked: boolean };
} | null> {
	const root = el.shadowRoot;
	if (!root) return null;

	const find = (value: EventKind) =>
		root.querySelector<HTMLElement>(
			`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
		);
	const multiDayEl = find("multiDay");
	const windowEl = find("window");
	if (!multiDayEl || !windowEl) return null;

	const container =
		multiDayEl.closest<HTMLElement>(
			'wa-radio-group, [role="radiogroup"], fieldset',
		) ?? multiDayEl.parentElement;
	if (!container) return null;

	await settleRadioGroup(container);
	if (
		!container.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
	) {
		return null;
	}

	const radios = [
		...container.querySelectorAll<HTMLElement>('wa-radio, input[type="radio"]'),
	];
	if (radios.length !== 3) return null;

	const oneDayEl = radios.find((radio) => {
		const value = radio.getAttribute("value") ?? "";
		return value !== "multiDay" && value !== "window";
	});
	if (!oneDayEl) return null;

	return {
		question: questionLabel(root, container),
		oneDay: {
			label: optionText(oneDayEl),
			checked: isChecked(oneDayEl),
		},
		multiDay: {
			label: optionText(multiDayEl),
			checked: isChecked(multiDayEl),
		},
		window: {
			label: optionText(windowEl),
			checked: isChecked(windowEl),
		},
	};
}

test("en español, el editor traduce la pregunta '¿Cómo es?' y las tres opciones con ejemplo", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.draft = {
		title: "Festival de verano",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		allDay: true,
		kind: "multiDay",
	};
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	const kind = await readSpanishKind(el);
	expect(kind).not.toBeNull();
	if (!kind) return;

	expect(kind.question).toBe("¿Cómo es?");
	expect(kind.question).not.toMatch(/\b(what is it like|event)\b/i);

	expect(kind.oneDay.label).toContain("Un día");
	expect(kind.oneDay.label).toContain("Una cena, una cita, un concierto");
	expect(kind.oneDay.label).not.toMatch(/\b(one day|evento|event)\b/i);
	expect(kind.oneDay.checked).toBe(false);

	expect(kind.multiDay.label).toContain("Varios días seguidos");
	expect(kind.multiDay.label).toContain("Voy todos: un viaje, un festival");
	expect(kind.multiDay.label).not.toMatch(/\b(several days|evento|event)\b/i);
	expect(kind.multiDay.checked).toBe(true);

	expect(kind.window.label).toContain("Elijo qué día voy");
	expect(kind.window.label).toContain(
		"Abierto un tiempo: exposición, mercadillo",
	);
	expect(kind.window.label).not.toMatch(/\b(pick which day|evento|event)\b/i);
	expect(kind.window.checked).toBe(false);
});
