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

test("en español, el botón del plan dice Quitar plan", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.draft = {
		title: "Circo de invierno",
		startDate: new Date(2026, 6, 7),
		endDate: new Date(2026, 6, 10),
		allDay: true,
		kind: "window",
		plannedAt: new Date(2026, 6, 8, 18, 30),
	};
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	const labels = [...(el.shadowRoot?.querySelectorAll("wa-button") ?? [])].map(
		(button) => button.textContent?.trim(),
	);
	expect(labels).toContain("Quitar plan");
});
