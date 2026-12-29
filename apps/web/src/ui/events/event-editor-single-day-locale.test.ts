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

type Updatable = HTMLElement & {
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

function isVisible(el: HTMLElement): boolean {
	if (el.hidden) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function queryField(el: PlanuEventEditor, name: string): Updatable | null {
	return el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`) ?? null;
}

function fieldLabel(el: PlanuEventEditor, name: string): string {
	const input = queryField(el, name);
	if (!input) return "";
	return (
		input.getAttribute("label")?.trim() ||
		normalizedText(input.querySelector('[slot="label"]')) ||
		""
	);
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = queryField(el, name);
	if (!input) throw new Error(`Field "${name}" is not in the DOM`);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await input.updateComplete;
	await el.updateComplete;
	await input.updateComplete;
}

function whenHints(el: PlanuEventEditor): string[] {
	const hints: string[] = [];
	const endTime = queryField(el, "endTime");
	if (endTime) {
		const attrHint = endTime.getAttribute("hint")?.trim();
		if (attrHint) hints.push(attrHint);
		const slotHint = normalizedText(endTime.querySelector('[slot="hint"]'));
		if (slotHint) hints.push(slotHint);
		const shadowHint =
			endTime.shadowRoot?.querySelector<HTMLElement>('[part="hint"]');
		if (shadowHint && isVisible(shadowHint)) {
			const text = normalizedText(shadowHint);
			if (text && !hints.includes(text)) hints.push(text);
		}
	}

	const whenFieldset = el.shadowRoot?.querySelector(
		"form fieldset:not(fieldset fieldset)",
	);
	if (whenFieldset) {
		const candidates = [
			...whenFieldset.querySelectorAll<HTMLElement>(
				'[role="status"], small, p, wa-callout',
			),
		];
		for (const node of candidates) {
			if (!isVisible(node)) continue;
			const text = normalizedText(node);
			if (text && !hints.includes(text)) hints.push(text);
		}
	}
	return hints;
}

test("en español, 'Un día' muestra Día, Empieza y Termina, y avisa del día siguiente en español", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	expect(queryField(el, "endDate")).toBeNull();
	expect(fieldLabel(el, "startDate")).toBe("Día");
	expect(fieldLabel(el, "startTime")).toBe("Empieza");
	expect(fieldLabel(el, "endTime")).toBe("Termina");

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "22:00");
	await typeField(el, "endTime", "02:00");

	const hintText = whenHints(el).join(" ");
	expect(hintText).toMatch(/día siguiente/i);
	expect(hintText).not.toMatch(/\b(next day|evento|event)\b/i);
});
