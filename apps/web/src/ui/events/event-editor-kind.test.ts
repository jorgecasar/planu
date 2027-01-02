import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import type { EventKind } from "../../domain/event-plan.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type Updatable = HTMLElement & {
	value?: string;
	checked?: boolean;
	updateComplete?: Promise<unknown>;
};

type KindChoice = "oneDay" | EventKind;

type RadioOption = {
	element: HTMLElement;
	value: string;
	checked: boolean;
	label: string;
};

type KindControl = {
	container: HTMLElement;
	question: string;
	oneDay: RadioOption;
	multiDay: RadioOption;
	window: RadioOption;
};

afterEach(() => {
	document.body.replaceChildren();
});

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

function setState(el: PlanuEventEditor, key: string, value: unknown): void {
	(el as unknown as Record<string, unknown>)[key] = value;
}

function fakeRepository() {
	const calls: { values: PlanuEvent; ownerUid?: string; id?: string }[] = [];
	return {
		calls,
		create: async (values: PlanuEvent, ownerUid: string) => {
			calls.push({ values, ownerUid });
			return { id: "new-id" };
		},
		update: async (id: string, values: PlanuEvent) => {
			calls.push({ values, id });
		},
	};
}

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Summer festival",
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

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = el.shadowRoot?.querySelector<Updatable>(
		'wa-input[name="title"]',
	);
	await host?.updateComplete;
	const inner = host?.shadowRoot?.querySelector("input");
	if (!inner) throw new Error("Title field is not in the DOM");
	inner.value = value;
	inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`);
	if (!input) throw new Error(`Field "${name}" is not in the DOM`);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await input.updateComplete;
	await el.updateComplete;
	await input.updateComplete;
}

async function submitAndWaitForClose(el: PlanuEventEditor): Promise<void> {
	const closed = new Promise<void>((resolve) => {
		el.addEventListener("planu-editor-close", () => resolve(), { once: true });
	});
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	form.requestSubmit();
	await closed;
	await el.updateComplete;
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

async function settleRadioGroup(container: HTMLElement): Promise<void> {
	if (!container.matches("wa-radio-group")) return;
	const group = container as Updatable;
	const radios = [...container.querySelectorAll<Updatable>("wa-radio")];
	await group.updateComplete;
	await Promise.all(radios.map((radio) => radio.updateComplete));
	// WaRadioGroup.syncRadioElements() sets radio.checked after each radio updates.
	await Promise.resolve();
	await Promise.all(radios.map((radio) => radio.updateComplete));
}

function questionLabel(root: ShadowRoot, container: HTMLElement): string {
	const direct =
		container.getAttribute("label")?.trim() ||
		normalizedText(container.querySelector('[slot="label"]')) ||
		container.getAttribute("aria-label")?.trim();
	if (direct) return direct;

	const labelledBy = container.getAttribute("aria-labelledby")?.trim();
	if (labelledBy) {
		const referenced = labelledBy
			.split(/\s+/)
			.map((id) => normalizedText(root.getElementById(id)))
			.filter(Boolean)
			.join(" ");
		if (referenced) return referenced;
	}

	const fieldset = container.closest("fieldset");
	const legend = normalizedText(fieldset?.querySelector(":scope > legend"));
	if (legend && legend !== "When" && legend !== "Cuándo") return legend;
	return "";
}

function readOption(element: HTMLElement): RadioOption {
	if (element instanceof HTMLInputElement) {
		const label =
			normalizedText(element.closest("label")) ||
			normalizedText(element.labels?.[0]);
		return {
			element,
			value: element.value,
			checked: element.checked,
			label,
		};
	}
	const radio = element as Updatable;
	const checked =
		Boolean(radio.checked) || radio.getAttribute("aria-checked") === "true";
	return {
		element,
		value: radio.getAttribute("value") ?? String(radio.value ?? ""),
		checked,
		label: normalizedText(radio),
	};
}

async function revealHow(el: PlanuEventEditor): Promise<void> {
	const details = el.shadowRoot?.querySelector<HTMLDetailsElement>(
		'details[data-field="kind"]',
	);
	if (details && !details.open) {
		details.open = true;
	}
	await el.updateComplete;
}

async function readKindControl(
	el: PlanuEventEditor,
): Promise<KindControl | null> {
	const root = el.shadowRoot;
	if (!root) return null;

	const multiDayEl = root.querySelector<HTMLElement>(
		'wa-radio[value="multiDay"], input[type="radio"][value="multiDay"]',
	);
	const windowEl = root.querySelector<HTMLElement>(
		'wa-radio[value="window"], input[type="radio"][value="window"]',
	);
	if (!multiDayEl || !windowEl) return null;

	const container =
		multiDayEl.closest<HTMLElement>(
			'wa-radio-group, [role="radiogroup"], fieldset',
		) ?? multiDayEl.parentElement;
	if (!container) return null;
	if (!isVisible(container)) {
		await revealHow(el);
	}
	if (!isVisible(container)) return null;

	await settleRadioGroup(container);
	if (!isVisible(container)) return null;

	const radios = [
		...container.querySelectorAll<HTMLElement>('wa-radio, input[type="radio"]'),
	].map(readOption);
	if (radios.length !== 3) return null;

	const multiDay = radios.find((radio) => radio.value === "multiDay");
	const windowOpt = radios.find((radio) => radio.value === "window");
	const oneDay = radios.find(
		(radio) => radio.value !== "multiDay" && radio.value !== "window",
	);
	if (!oneDay || !multiDay || !windowOpt) return null;

	return {
		container,
		question: questionLabel(root, container),
		oneDay,
		multiDay,
		window: windowOpt,
	};
}

async function chooseKind(
	el: PlanuEventEditor,
	value: KindChoice,
): Promise<void> {
	const control = await readKindControl(el);
	if (!control) throw new Error("Kind question is not shown");
	const option = control[value];
	option.element.click();
	const group = option.element.closest<Updatable>("wa-radio-group");
	await group?.updateComplete;
	await (option.element as Updatable).updateComplete;
	// WaRadioGroup dispatches input and change from a microtask after updateComplete.
	await Promise.resolve();
	await el.updateComplete;
	await settleRadioGroup(control.container);
}

function findClearButton(el: PlanuEventEditor): HTMLElement | undefined {
	const whenFieldset = el.shadowRoot?.querySelector(
		"form fieldset:not(fieldset fieldset)",
	);
	return [
		...(whenFieldset?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((button) => /^clear\b/i.test(normalizedText(button)));
}

test("un borrador de varios días con kind multiDay muestra la pregunta, lo preselecciona y lo guarda", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.draft = {
			title: "Summer festival",
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			allDay: true,
			kind: "multiDay",
		};
		editor.open = true;
	});

	const kind = await readKindControl(el);
	expect(kind).not.toBeNull();
	if (!kind) return;

	expect(kind.question).toBe("What is it like?");
	expect(kind.oneDay.label).toMatch(/one day/i);
	expect(kind.multiDay.label).toMatch(/several days in a row/i);
	expect(kind.window.label).toMatch(/pick which day/i);
	expect(kind.oneDay.checked).toBe(false);
	expect(kind.multiDay.checked).toBe(true);
	expect(kind.window.checked).toBe(false);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "multiDay" });
});

test("un borrador de varios días con kind window lo preselecciona, lo guarda y permite cambiarlo a multiDay", async () => {
	const repository = fakeRepository();
	const circusDraft: Partial<PlanuEvent> = {
		title: "Winter circus",
		startDate: new Date(2026, 10, 20),
		endDate: new Date(2027, 0, 6),
		allDay: true,
		kind: "window",
	};
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.draft = circusDraft;
		editor.open = true;
	});

	const initial = await readKindControl(el);
	expect(initial).not.toBeNull();
	if (!initial) return;
	expect(initial.window.checked).toBe(true);
	expect(initial.multiDay.checked).toBe(false);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "window" });

	el.draft = circusDraft;
	el.open = true;
	await el.updateComplete;

	await chooseKind(el, "multiDay");
	const changed = await readKindControl(el);
	expect(changed?.multiDay.checked).toBe(true);
	expect(changed?.window.checked).toBe(false);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values).toMatchObject({ kind: "multiDay" });
});

test("al editar un evento de varios días preselecciona su kind guardado y permite cambiarlo", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = storedEvent({ kind: "multiDay" });
		editor.open = true;
	});

	const first = await readKindControl(el);
	expect(first).not.toBeNull();
	expect(first?.multiDay.checked).toBe(true);
	expect(first?.window.checked).toBe(false);

	await chooseKind(el, "window");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.id).toBe("e1");
	expect(repository.calls[0]?.values).toMatchObject({ kind: "window" });

	el.event = storedEvent({ kind: "window" });
	el.open = true;
	await el.updateComplete;

	const second = await readKindControl(el);
	expect(second).not.toBeNull();
	expect(second?.window.checked).toBe(true);
	expect(second?.multiDay.checked).toBe(false);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values).toMatchObject({ kind: "window" });
});

test("al escribir fechas de varios días a mano aparece la pregunta y guarda la opción elegida", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	expect((await readKindControl(el))?.oneDay.checked).toBe(true);

	await fillTitle(el, "Art exhibition");
	await typeField(el, "startDate", "2026-07-07");
	// Still 1 day: no endDate field, and option 1 stays selected.
	expect((await readKindControl(el))?.oneDay.checked).toBe(true);
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();

	await chooseKind(el, "multiDay");
	await typeField(el, "endDate", "2026-07-10");
	const shown = await readKindControl(el);
	expect(shown?.multiDay.checked).toBe(true);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "multiDay" });

	el.open = true;
	await el.updateComplete;

	await fillTitle(el, "Book fair");
	await chooseKind(el, "window");
	await typeField(el, "startDate", "2026-07-07");
	await typeField(el, "endDate", "2026-07-10");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values).toMatchObject({ kind: "window" });
});

test("un evento con hora que cruza la medianoche local abre en Un día pero permite elegir y guardar kind", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = storedEvent({
			title: "Midnight concert",
			startDate: new Date(2026, 6, 4, 23, 0),
			endDate: new Date(2026, 6, 5, 1, 0),
			allDay: false,
		});
		editor.open = true;
	});

	const kind = await readKindControl(el);
	expect(kind).not.toBeNull();
	expect(kind?.oneDay.checked).toBe(true);

	await chooseKind(el, "multiDay");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "multiDay" });
});

test("con 1 día o sin fecha muestra la pregunta con la opción de un día seleccionada", async () => {
	const empty = await mount((editor) => {
		editor.open = true;
	});
	expect((await readKindControl(empty))?.oneDay.checked).toBe(true);
	empty.remove();

	const endOnly = await mount((editor) => {
		editor.event = storedEvent({
			startDate: null,
			endDate: new Date(2026, 6, 10),
			allDay: true,
		});
		editor.open = true;
	});
	expect((await readKindControl(endOnly))?.oneDay.checked).toBe(true);
	endOnly.remove();

	const singleAllDay = await mount((editor) => {
		editor.draft = {
			title: "Day trip",
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 4),
			allDay: true,
		};
		editor.open = true;
	});
	expect((await readKindControl(singleAllDay))?.oneDay.checked).toBe(true);
	singleAllDay.remove();

	const singleTimed = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
		});
		editor.open = true;
	});
	expect((await readKindControl(singleTimed))?.oneDay.checked).toBe(true);
});

test("elegir un día en un evento de varios días iguala el fin al inicio y guarda sin kind", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.draft = {
			title: "Summer festival",
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			allDay: true,
			kind: "multiDay",
		};
		editor.open = true;
	});

	expect((await readKindControl(el))?.multiDay.checked).toBe(true);

	await chooseKind(el, "oneDay");
	expect((await readKindControl(el))?.oneDay.checked).toBe(true);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.kind).toBeUndefined();
	expect(repository.calls[0]?.values.endDate).toEqual(new Date(2026, 6, 7));

	el.draft = undefined;
	el.event = storedEvent({ kind: "window" });
	el.open = true;
	await el.updateComplete;

	expect((await readKindControl(el))?.window.checked).toBe(true);

	await chooseKind(el, "oneDay");
	const clearStart = findClearButton(el);
	expect(clearStart).toBeDefined();
	clearStart?.click();
	await el.updateComplete;

	expect((await readKindControl(el))?.oneDay.checked).toBe(true);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values.kind).toBeUndefined();
});

test("cambiar de borrador con el editor abierto actualiza el kind preseleccionado", async () => {
	const el = await mount((editor) => {
		editor.draft = {
			title: "Summer festival",
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			allDay: true,
			kind: "multiDay",
		};
		editor.open = true;
	});

	const first = await readKindControl(el);
	expect(first?.multiDay.checked).toBe(true);
	expect(first?.window.checked).toBe(false);

	el.draft = {
		title: "Winter circus",
		startDate: new Date(2026, 10, 20),
		endDate: new Date(2027, 0, 6),
		allDay: true,
		kind: "window",
	};
	await el.updateComplete;

	const second = await readKindControl(el);
	expect(second?.window.checked).toBe(true);
	expect(second?.multiDay.checked).toBe(false);
});
