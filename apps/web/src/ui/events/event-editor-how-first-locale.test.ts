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

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Festival de verano",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		allDay: true,
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function isVisible(el: HTMLElement): boolean {
	if (el.hidden) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function findSpanishChangeTrigger(el: PlanuEventEditor): HTMLElement | null {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return null;

	const buttons = [
		...form.querySelectorAll<HTMLElement>('wa-button, button, [role="button"]'),
	].filter(isVisible);
	const exactButton = buttons.find((node) =>
		/^cambiar$/i.test(normalizedText(node)),
	);
	if (exactButton) return exactButton;

	const summaries = [
		...form.querySelectorAll<HTMLElement>('summary, [slot="summary"]'),
	].filter(isVisible);
	return (
		summaries.find((node) => /\bcambiar\b/i.test(normalizedText(node))) ?? null
	);
}

function collapsedSummaryText(trigger: HTMLElement): string {
	const summary = trigger.closest<HTMLElement>('summary, [slot="summary"]');
	return normalizedText(summary);
}

test("en español, al editar «¿Cómo es?» aparece plegada con la opción actual y «Cambiar», sin decir «evento»", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.event = storedEvent({ kind: "multiDay" });
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	const visibleRadios = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			'wa-radio, input[type="radio"]',
		) ?? []),
	].filter(isVisible);
	expect(visibleRadios).toHaveLength(0);

	const trigger = findSpanishChangeTrigger(el);
	expect(trigger).not.toBeNull();
	if (!trigger) return;

	const summary = collapsedSummaryText(trigger);
	expect(summary).toContain("Varios días seguidos");
	expect(summary).toContain("Cambiar");
	expect(summary).not.toMatch(/\b(change|evento|event)\b/i);

	const heading = normalizedText(el.shadowRoot?.querySelector("h2"));
	expect(heading.toLowerCase()).toContain("plan");
	expect(heading).not.toMatch(/\bevento\b/i);

	trigger.click();
	await el.updateComplete;

	const group = el.shadowRoot?.querySelector<Updatable>("wa-radio-group");
	await group?.updateComplete;
	const radiosAfter = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			'wa-radio, input[type="radio"]',
		) ?? []),
	].filter(isVisible);
	expect(radiosAfter).toHaveLength(3);
	expect(
		radiosAfter.map((radio) => normalizedText(radio)).join(" "),
	).not.toMatch(/\b(evento|event)\b/i);
});
