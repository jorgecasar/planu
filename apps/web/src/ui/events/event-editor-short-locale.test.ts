/**
 * Spanish locale unit tests for HU-1183: exact labels for the two collapsibles
 * ("+ Etiquetas" and "+ Imagen, enlace y abierto a cualquiera") and no
 * repeated visible titles.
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
		title: "Concierto de verano",
		startDate: new Date(2027, 6, 4, 20, 0),
		endDate: new Date(2027, 6, 4, 22, 0),
		allDay: false,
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
		"wa-input, wa-textarea, wa-tag-input, wa-button, wa-callout, wa-tag",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(configure: (editor: PlanuEventEditor) => void) {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	configure(el);
	document.body.append(el);
	await settle(el);
	return el;
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function isVisuallyShown(node: Element | null | undefined): boolean {
	if (!(node instanceof HTMLElement)) return false;
	if (node.hidden) return false;
	if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
		return false;
	}
	const style = getComputedStyle(node);
	if (style.clipPath === "inset(50%)") return false;
	if (style.clip === "rect(0px, 0px, 0px, 0px)") return false;
	const rect = node.getBoundingClientRect();
	return rect.width > 1 && rect.height > 1;
}

function field(el: PlanuEventEditor, selector: string): FieldControl | null {
	return el.shadowRoot?.querySelector<FieldControl>(selector) ?? null;
}

function disclosureTriggers(el: PlanuEventEditor): HTMLElement[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	return [
		...form.querySelectorAll<HTMLElement>(
			"details > summary, button[aria-expanded], wa-button[aria-expanded]",
		),
	].filter((node) => isVisuallyShown(node));
}

function visibleFormTitles(el: PlanuEventEditor): string[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	const titles: string[] = [];

	const add = (raw: string) => {
		const cleaned = raw.replace(/\s+/g, " ").trim();
		if (cleaned) titles.push(cleaned);
	};

	for (const node of form.querySelectorAll("summary, legend, label")) {
		if (!isVisuallyShown(node)) continue;
		add(normalizedText(node));
	}

	for (const control of form.querySelectorAll(
		"wa-input, wa-textarea, wa-tag-input",
	)) {
		if (!isVisuallyShown(control)) continue;
		const labelPart = control.shadowRoot?.querySelector(
			'[part~="form-control-label"], [part~="label"]',
		);
		if (!labelPart || !isVisuallyShown(labelPart)) continue;
		const slotted = control.querySelector('[slot="label"]');
		if (slotted) {
			if (isVisuallyShown(slotted)) add(normalizedText(slotted));
			continue;
		}
		const text = normalizedText(labelPart);
		if (text) add(text);
	}

	return titles;
}

function duplicateTitles(titles: string[]): string[] {
	const seen = new Set<string>();
	const duplicates: string[] = [];
	for (const title of titles) {
		const key = title.replace(/^\+\s*/, "").toLowerCase();
		if (seen.has(key)) {
			duplicates.push(key);
		} else {
			seen.add(key);
		}
	}
	return duplicates;
}

test("en español, los dos desplegables dicen «+ Etiquetas» y «+ Imagen, enlace y abierto a cualquiera»", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	expect(isVisuallyShown(field(el, '[name="title"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="startDate"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="location"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="description"]'))).toBe(true);

	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(false);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(false);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(false);

	const triggers = disclosureTriggers(el);
	expect(triggers.map((node) => normalizedText(node))).toEqual([
		"+ Etiquetas",
		"+ Imagen, enlace y abierto a cualquiera",
	]);

	triggers[0]?.click();
	await settle(el);
	expect(isVisuallyShown(field(el, "wa-tag-input"))).toBe(true);

	triggers[1]?.click();
	await settle(el);
	expect(isVisuallyShown(field(el, "#cover"))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="infoUrl"]'))).toBe(true);
	expect(isVisuallyShown(field(el, '[name="isPublic"]'))).toBe(true);
});

test("en español, no hay títulos repetidos al desplegar ambos bloques", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const triggers = disclosureTriggers(el);
	expect(triggers).toHaveLength(2);
	triggers[0]?.click();
	triggers[1]?.click();
	await settle(el);

	expect(duplicateTitles(visibleFormTitles(el))).toEqual([]);
});

test("en español, un plan con datos en un bloque abre sólo ese bloque", async () => {
	const withPublic = await mount((editor) => {
		editor.event = storedEvent({ isPublic: true });
		editor.open = true;
	});
	expect(isVisuallyShown(field(withPublic, "wa-tag-input"))).toBe(false);
	expect(isVisuallyShown(field(withPublic, '[name="isPublic"]'))).toBe(true);

	const withTags = await mount((editor) => {
		editor.event = storedEvent({ tags: ["música"] });
		editor.open = true;
	});
	expect(isVisuallyShown(field(withTags, "wa-tag-input"))).toBe(true);
	expect(isVisuallyShown(field(withTags, '[name="isPublic"]'))).toBe(false);
});
