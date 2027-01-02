import { expect, test, vi } from "vitest";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

/** Opening hours: Mon/Wed/Fri Jan 4–15 2027, 10:00–14:00. */
const openingHours = {
	shifts: [
		{
			startDate: new Date(2027, 0, 4),
			endDate: new Date(2027, 0, 15),
			weekdays: [1, 3, 5],
			opens: "10:00",
			closes: "14:00",
		},
	],
	closedDays: [],
};

/** A closed day within the shift range: Monday Jan 4 2027. */
const closedHours = {
	...openingHours,
	closedDays: [new Date(2027, 0, 4)],
};

/** The English text `msg()` returns for the opening-hours warning. */
const warningText = "Outside opening hours.";

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function fakeRepository() {
	const calls: { values: unknown; ownerUid?: string }[] = [];
	return {
		calls,
		create: async (values: unknown, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
	};
}

function setState(el: PlanuEventEditor, key: string, value: unknown): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

function field(el: PlanuEventEditor, name: string): HTMLInputElement {
	const found = el.shadowRoot?.querySelector<HTMLInputElement>(
		`wa-input[name="${name}"]`,
	);
	if (!found) throw new Error(`Field "${name}" is not in the DOM`);
	return found;
}

type InputHost = HTMLElement & { updateComplete?: Promise<unknown> };

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await (input as InputHost).updateComplete;
	await el.updateComplete;
	await (input as InputHost).updateComplete;
}

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = field(el, "title") as InputHost;
	await host.updateComplete;
	const inner = host.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("El campo de título no está en el DOM");
	inner.value = value;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

function submit(el: PlanuEventEditor): void {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
}

async function fillTimedEvent(
	el: PlanuEventEditor,
	{
		startDate,
		startTime,
		endTime,
	}: {
		startDate: string;
		startTime: string;
		endTime: string;
	},
): Promise<void> {
	await fillTitle(el, "Cena");
	await typeField(el, "startDate", startDate);
	await typeField(el, "startTime", startTime);
	await typeField(el, "endTime", endTime);
}

test("fuera de los turnos avisa sin impedir guardar", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "openingHours", openingHours);
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	await fillTimedEvent(el, {
		startDate: "2027-01-04",
		startTime: "09:00",
		endTime: "10:00",
	});

	submit(el);
	await el.updateComplete;

	expect(el.shadowRoot?.textContent).toContain(warningText);

	// A warning never blocks the save.
	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));

	el.remove();
});

test("dentro de los turnos no avisa y guarda", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "openingHours", openingHours);
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	await fillTimedEvent(el, {
		startDate: "2027-01-04",
		startTime: "12:00",
		endTime: "13:00",
	});

	submit(el);
	await el.updateComplete;

	expect(el.shadowRoot?.textContent).not.toContain(warningText);

	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));

	el.remove();
});

test("día cerrado avisa sin impedir guardar", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		setState(editor, "openingHours", closedHours);
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	await fillTimedEvent(el, {
		startDate: "2027-01-04",
		startTime: "12:00",
		endTime: "13:00",
	});

	submit(el);
	await el.updateComplete;

	expect(el.shadowRoot?.textContent).toContain(warningText);

	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));

	el.remove();
});

test("sin horarios configurados no avisa y guarda", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
	await fillTimedEvent(el, {
		startDate: "2027-01-04",
		startTime: "12:00",
		endTime: "13:00",
	});

	submit(el);
	await el.updateComplete;

	expect(el.shadowRoot?.textContent).not.toContain(warningText);

	await vi.waitFor(() => expect(repository.calls).toHaveLength(1));

	el.remove();
});
