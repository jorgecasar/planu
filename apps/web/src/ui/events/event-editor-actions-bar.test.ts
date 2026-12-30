import { expect, test } from "vitest";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const actionsBar = (el: PlanuEventEditor): HTMLElement => {
	const found = el.shadowRoot?.querySelector<HTMLElement>(".actions");
	if (!found) throw new Error("No .actions bar in the editor");
	return found;
};

const computed = (el: HTMLElement) => getComputedStyle(el);

test("the save bar separates from the form with border and background when creating", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const style = computed(actionsBar(el));

	expect(style.borderTopStyle).not.toBe("none");
	expect(parseFloat(style.borderTopWidth)).toBeGreaterThan(0);
	expect(style.backgroundColor).not.toBe("transparent");
	expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

	el.remove();
});

test("the save bar separates from the form with border and background when editing", async () => {
	const el = await mount((editor) => {
		editor.event = {
			id: "1",
			title: "Cena",
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
			isPublic: false,
			memberIds: ["abc"],
			roles: {},
			tags: [],
		};
		editor.open = true;
	});

	const style = computed(actionsBar(el));

	expect(style.borderTopStyle).not.toBe("none");
	expect(parseFloat(style.borderTopWidth)).toBeGreaterThan(0);
	expect(style.backgroundColor).not.toBe("transparent");
	expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

	el.remove();
});
