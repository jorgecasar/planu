import { afterEach, expect, test } from "vitest";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

afterEach(() => {
	document.body.replaceChildren();
});

function publicCheckbox(el: PlanuEventEditor): HTMLInputElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLInputElement>(
			'input[type="checkbox"][name="isPublic"]',
		) ?? null
	);
}

test("la casilla de acto público se titula It is a public event", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		const label = checkbox.closest("label");
		expect(label?.textContent?.trim()).toBe("It is a public event");
	} finally {
		el.remove();
	}
});

test("la explicación de la casilla es el texto exacto en inglés", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	try {
		const hint = el.shadowRoot?.getElementById("public-hint");
		expect(hint).not.toBeNull();
		expect(hint?.textContent?.trim()).toBe(
			"For example, a concert. Planu will be able to suggest information. Your plan stays private: only the people you choose can see it.",
		);
	} finally {
		el.remove();
	}
});

test("la casilla y su explicación quedan vinculadas por aria-describedby", async () => {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	el.open = true;
	document.body.append(el);
	await el.updateComplete;

	try {
		const checkbox = publicCheckbox(el);
		expect(checkbox).not.toBeNull();
		if (!checkbox) return;
		const hintId = checkbox.getAttribute("aria-describedby");
		expect(hintId).toBe("public-hint");
		expect(el.shadowRoot?.getElementById(hintId ?? "")).not.toBeNull();
	} finally {
		el.remove();
	}
});
