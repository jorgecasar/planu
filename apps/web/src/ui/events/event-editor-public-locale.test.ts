import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { initLocale } from "../../i18n/localization.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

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

function publicCheckbox(el: PlanuEventEditor): HTMLInputElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLInputElement>(
			'input[type="checkbox"][name="isPublic"]',
		) ?? null
	);
}

test("en español, la casilla se titula Es un acto público", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		const label = checkbox.closest("label");
		expect(label?.textContent?.trim()).toBe("Es un acto público");
	} finally {
		el.remove();
	}
});

test("en español, la explicación es el texto exacto de la tarjeta", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	try {
		const hint = el.shadowRoot?.getElementById("public-hint");
		expect(hint).not.toBeNull();
		expect(hint?.textContent?.trim()).toBe(
			"Por ejemplo, un concierto. Planu podrá sugerirte información. Tu plan sigue siendo privado: solo lo ve quien tú decidas",
		);
	} finally {
		el.remove();
	}
});
