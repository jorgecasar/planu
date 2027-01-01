/**
 * HU-1346: the empty-title validation error goes through msg() and is
 * translated into Spanish when the locale is "es".
 */

import { afterAll, afterEach, expect, test, vi } from "vitest";
import type { PlanuEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type FieldControl = HTMLElement & {
	updateComplete?: Promise<unknown>;
};

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	const controls = el.shadowRoot?.querySelectorAll<FieldControl>(
		"wa-input, wa-button, wa-textarea, wa-checkbox, wa-radio, wa-radio-group, wa-details",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = {
		create: async (_values: PlanuEvent, _ownerUid: string) => ({
			id: "new-id",
		}),
		update: async (_id: string, _values: PlanuEvent) => {},
	};
	internals["user"] = { uid: "abc" };
	el.open = true;
	document.body.append(el);
	await settle(el);
	return el;
}

async function requestSubmitAndSettle(el: PlanuEventEditor): Promise<void> {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
	await settle(el);
	await new Promise((resolve) => setTimeout(resolve, 0));
	await settle(el);
}

function fieldError(el: PlanuEventEditor, name: string): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			`[data-field-error="${name}"][role="alert"]`,
		) ?? null
	);
}

test("en español, el error de título vacío pasa por msg() y se muestra traducido", async () => {
	const enEditor = await mount();
	await requestSubmitAndSettle(enEditor);
	const enMessage = fieldError(enEditor, "title")?.textContent?.trim() ?? "";
	enEditor.remove();

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const esEditor = await mount();
	await requestSubmitAndSettle(esEditor);
	const esMessage = fieldError(esEditor, "title")?.textContent?.trim() ?? "";
	esEditor.remove();

	expect(enMessage.length).toBeGreaterThan(0);
	expect(esMessage.length).toBeGreaterThan(0);
	expect(esMessage).not.toBe(enMessage);
	expect(esMessage).not.toMatch(
		/\b(title|please|fill|required|enter|must|characters|field)\b/i,
	);
});
