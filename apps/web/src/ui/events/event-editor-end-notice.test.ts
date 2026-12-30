import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type Updatable = HTMLElement & {
	value?: string;
	updateComplete?: Promise<unknown>;
};

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Summer plan",
		startDate: new Date(2026, 6, 4, 19, 30),
		endDate: new Date(2026, 6, 4, 23, 0),
		allDay: false,
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function field(el: PlanuEventEditor, name: string): Updatable {
	const found = el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`);
	if (!found) throw new Error(`Field "${name}" is not in the DOM`);
	return found;
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await input.updateComplete;
	await el.updateComplete;
}

function notice(el: PlanuEventEditor): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>("[data-end-corrected]") ?? null
	);
}

test("shows an end-corrected notice when the typed end is pulled back", async () => {
	const el = await mount((editor) => {
		editor.open = true;
		editor.draft = { kind: "window" };
	});

	await typeField(el, "startDate", "2026-07-10");
	await typeField(el, "endDate", "2026-07-01");

	const shown = notice(el);
	expect(shown).not.toBeNull();
	expect(shown?.textContent).toContain(
		"The end was adjusted so it does not come before the start.",
	);
	expect(shown?.getAttribute("role")).toBe("status");
	expect(
		field(el, "endDate")
			.closest("fieldset")
			?.contains(shown as Node),
	).toBe(true);

	el.remove();
});

test("hides the end-corrected notice after a non-correcting change, clear, reopen, or other event", async () => {
	const el = await mount((editor) => {
		editor.open = true;
		editor.draft = { kind: "window" };
	});

	await typeField(el, "startDate", "2026-07-10");
	await typeField(el, "endDate", "2026-07-01");
	expect(notice(el)).not.toBeNull();

	await typeField(el, "endDate", "2026-07-15");
	expect(notice(el)).toBeNull();

	await typeField(el, "endDate", "2026-07-01");
	expect(notice(el)).not.toBeNull();

	const clearStart = [
		...((el.shadowRoot?.querySelectorAll("wa-button") as
			| NodeListOf<HTMLElement>
			| undefined) ?? []),
	].find((button) => button.textContent?.trim() === "Clear start");
	clearStart?.click();
	await el.updateComplete;
	expect(notice(el)).toBeNull();

	await typeField(el, "startDate", "2026-07-10");
	await typeField(el, "endDate", "2026-07-01");
	expect(notice(el)).not.toBeNull();

	el.open = false;
	await el.updateComplete;
	el.open = true;
	await el.updateComplete;
	expect(notice(el)).toBeNull();

	await typeField(el, "startDate", "2026-07-10");
	await typeField(el, "endDate", "2026-07-01");
	expect(notice(el)).not.toBeNull();

	el.event = storedEvent({ id: "e2", title: "Other" });
	await el.updateComplete;
	expect(notice(el)).toBeNull();

	el.remove();
});

test("does not show the end-corrected notice when a start field is corrected", async () => {
	const el = await mount((editor) => {
		editor.open = true;
		editor.draft = { kind: "window" };
	});

	// Proves the notice feature is active before checking the start-correction case.
	await typeField(el, "startDate", "2026-07-10");
	await typeField(el, "endDate", "2026-07-01");
	expect(notice(el)).not.toBeNull();

	await typeField(el, "endDate", "2026-07-15");
	expect(notice(el)).toBeNull();

	await typeField(el, "startDate", "2026-07-20");

	expect(field(el, "startDate").value).toBe("2026-07-15");
	expect(notice(el)).toBeNull();

	el.remove();
});
