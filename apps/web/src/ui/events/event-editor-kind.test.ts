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

type RadioOption = {
	element: HTMLElement;
	value: EventKind;
	checked: boolean;
	label: string;
};

type KindControl = {
	container: HTMLElement;
	question: string;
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

function readOption(element: HTMLElement, value: EventKind): RadioOption {
	if (element instanceof HTMLInputElement) {
		const label =
			normalizedText(element.closest("label")) ||
			normalizedText(element.labels?.[0]);
		return { element, value, checked: element.checked, label };
	}
	const radio = element as Updatable;
	const checked =
		Boolean(radio.checked) || radio.getAttribute("aria-checked") === "true";
	return { element, value, checked, label: normalizedText(radio) };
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
	if (!container || !isVisible(container)) return null;

	await settleRadioGroup(container);
	if (!isVisible(container)) return null;

	return {
		container,
		question: questionLabel(root, container),
		multiDay: readOption(multiDayEl, "multiDay"),
		window: readOption(windowEl, "window"),
	};
}

async function chooseKind(
	el: PlanuEventEditor,
	value: EventKind,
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

function findButton(
	el: PlanuEventEditor,
	label: string,
): HTMLElement | undefined {
	return [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((button) => normalizedText(button) === label);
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

	expect(kind.question.length).toBeGreaterThan(0);
	expect(kind.multiDay.label).toMatch(/all|every/i);
	expect(kind.window.label).toMatch(/any/i);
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

	expect(await readKindControl(el)).toBeNull();

	await fillTitle(el, "Art exhibition");
	await typeField(el, "startDate", "2026-07-07");
	// followStart sets endDate to the same day: still 1 day, so still hidden.
	expect(await readKindControl(el)).toBeNull();

	await typeField(el, "endDate", "2026-07-10");
	const shown = await readKindControl(el);
	expect(shown).not.toBeNull();

	await chooseKind(el, "multiDay");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "multiDay" });

	el.open = true;
	await el.updateComplete;

	await fillTitle(el, "Book fair");
	await typeField(el, "startDate", "2026-07-07");
	await typeField(el, "endDate", "2026-07-10");
	await chooseKind(el, "window");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(2);
	expect(repository.calls[1]?.values).toMatchObject({ kind: "window" });
});

test("un evento con hora que cruza la medianoche local también muestra la pregunta y guarda kind", async () => {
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

	await chooseKind(el, "multiDay");
	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({ kind: "multiDay" });
});

test("con 1 día o sin fecha no se muestra la pregunta", async () => {
	const empty = await mount((editor) => {
		editor.open = true;
	});
	expect(await readKindControl(empty)).toBeNull();
	empty.remove();

	const endOnly = await mount((editor) => {
		editor.event = storedEvent({
			startDate: null,
			endDate: new Date(2026, 6, 10),
			allDay: true,
		});
		editor.open = true;
	});
	expect(await readKindControl(endOnly)).toBeNull();
	endOnly.remove();

	const singleAllDay = await mount((editor) => {
		editor.draft = {
			title: "Day trip",
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 4),
			allDay: true,
			kind: "multiDay",
		};
		editor.open = true;
	});
	expect(await readKindControl(singleAllDay)).toBeNull();
	singleAllDay.remove();

	const singleTimed = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4, 19, 30),
			endDate: new Date(2026, 6, 4, 23, 0),
			allDay: false,
		});
		editor.open = true;
	});
	expect(await readKindControl(singleTimed)).toBeNull();
});

test("acortar a 1 día o limpiar el inicio oculta la pregunta y guarda sin kind", async () => {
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

	expect(await readKindControl(el)).not.toBeNull();

	await typeField(el, "endDate", "2026-07-07");
	expect(await readKindControl(el)).toBeNull();

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.kind).toBeUndefined();

	el.draft = undefined;
	el.event = storedEvent({ kind: "window" });
	el.open = true;
	await el.updateComplete;

	expect(await readKindControl(el)).not.toBeNull();

	const clearStart = findButton(el, "Clear start");
	expect(clearStart).toBeDefined();
	clearStart?.click();
	await el.updateComplete;

	expect(await readKindControl(el)).toBeNull();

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
