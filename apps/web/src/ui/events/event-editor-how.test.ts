import { render } from "lit";
import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";
import { renderHowFolded } from "./how-question.js";

type Updatable = HTMLElement & {
	value?: string | null;
	checked?: boolean;
	updateComplete?: Promise<unknown>;
};

type RadioOption = {
	element: HTMLElement;
	value: string;
	checked: boolean;
	label: string;
};

type HowControl = {
	container: HTMLElement;
	question: string;
	radios: RadioOption[];
	oneDay: RadioOption;
	multiDay: RadioOption;
	window: RadioOption;
};

const SAMPLE_SHIFT = {
	startDate: new Date(2026, 6, 7),
	endDate: new Date(2026, 6, 10),
	weekdays: [2, 4],
	opens: "10:00",
	closes: "18:00",
};

afterEach(() => {
	document.body.replaceChildren();
});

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

function setState(el: PlanuEventEditor, key: string, value: unknown): void {
	(el as unknown as Record<string, unknown>)[key] = value;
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

async function mount(
	setup: (el: PlanuEventEditor) => void,
): Promise<PlanuEventEditor> {
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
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

async function readHowControl(
	el: PlanuEventEditor,
): Promise<HowControl | null> {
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

	const radioEls = [
		...container.querySelectorAll<HTMLElement>('wa-radio, input[type="radio"]'),
	];
	if (radioEls.length !== 3) return null;

	const radios = radioEls.map(readOption);
	const multiDay = radios.find((radio) => radio.value === "multiDay");
	const windowOpt = radios.find((radio) => radio.value === "window");
	const oneDay = radios.find(
		(radio) => radio.value !== "multiDay" && radio.value !== "window",
	);
	if (!oneDay || !multiDay || !windowOpt) return null;

	return {
		container,
		question: questionLabel(root, container),
		radios,
		oneDay,
		multiDay,
		window: windowOpt,
	};
}

async function pickOption(
	el: PlanuEventEditor,
	choice: "oneDay" | "multiDay" | "window",
): Promise<void> {
	const control = await readHowControl(el);
	if (!control) throw new Error("How question with 3 options is not shown");
	const option = control[choice];
	option.element.click();
	const group = option.element.closest<Updatable>("wa-radio-group");
	await group?.updateComplete;
	await (option.element as Updatable).updateComplete;
	await Promise.resolve();
	await el.updateComplete;
	await settleRadioGroup(control.container);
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

function fieldValue(el: PlanuEventEditor, name: string): string | null {
	const input = el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`);
	return input ? String(input.value ?? "") : null;
}

function hasPlanFields(el: PlanuEventEditor): boolean {
	return el.shadowRoot?.querySelector('[name="plannedDate"]') !== null;
}

function hasHoursSection(el: PlanuEventEditor): boolean {
	return el.shadowRoot?.querySelector('details[data-field="hours"]') !== null;
}

function visibleNoticeTexts(el: PlanuEventEditor): string[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	const candidates = [
		...form.querySelectorAll<HTMLElement>(
			'[role="status"], small, p, [data-end-adjusted], wa-callout',
		),
	];
	return candidates
		.filter((node) => !node.closest("wa-radio") && isVisible(node))
		.map((node) => normalizedText(node))
		.filter(Boolean);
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

test("en plan nuevo el orden es título, 'What is it like?' y después los campos de fecha y hora", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const order = [
		...(el.shadowRoot?.querySelectorAll("form [name], form details") ?? []),
	].map((n) => n.getAttribute("data-field") ?? n.getAttribute("name"));

	expect(order.slice(0, 5)).toEqual([
		"title",
		"kind",
		"startDate",
		"startTime",
		"endTime",
	]);
});

test("al editar, 'What is it like?' se muestra plegada con la opción actual y 'Cambiar'", async () => {
	const el = await mount((editor) => {
		editor.event = storedEvent({ kind: "window" });
		editor.open = true;
	});

	const details = el.shadowRoot?.querySelector<HTMLDetailsElement>(
		'details[data-field="kind"]',
	);
	expect(details).not.toBeNull();
	expect(details?.open).toBe(false);

	const summary = normalizedText(details?.querySelector("summary"));
	expect(summary).toContain("What is it like?");
	expect(summary).toContain("I pick which day I go");
	expect(summary).toContain("Change");

	// The question is still inside, available after opening.
	await revealHow(el);
	const control = await readHowControl(el);
	expect(control?.window.checked).toBe(true);
});

test("renderHowFolded pinta la pregunta plegada con la opción actual y el control para cambiar", () => {
	const container = document.createElement("div");
	render(renderHowFolded("multiDay", document.createElement("div")), container);

	const details = container.querySelector("details");
	expect(details?.hasAttribute("open")).toBe(false);
	const summary = normalizedText(details?.querySelector("summary"));
	expect(summary).toContain("What is it like?");
	expect(summary).toContain("Several days in a row");
	expect(summary).toContain("Change");
});

test("el editor muestra siempre una sola pregunta 'What is it like?' con tres opciones y ejemplo", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const groups = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			'wa-radio-group, [role="radiogroup"]',
		) ?? []),
	].filter(isVisible);
	expect(groups).toHaveLength(1);

	const how = await readHowControl(el);
	expect(how).not.toBeNull();
	if (!how) return;

	expect(how.question).toBe("What is it like?");
	expect(how.radios).toHaveLength(3);

	expect(how.radios[0]?.element).toBe(how.oneDay.element);
	expect(how.radios[1]?.element).toBe(how.multiDay.element);
	expect(how.radios[2]?.element).toBe(how.window.element);

	// Each option has its title plus an example line.
	expect(how.oneDay.label).toMatch(/^One day\b/i);
	expect(how.oneDay.label.length).toBeGreaterThan("One day".length + 5);

	expect(how.multiDay.label).toMatch(/^Several days in a row\b/i);
	expect(how.multiDay.label.length).toBeGreaterThan(
		"Several days in a row".length + 5,
	);

	expect(how.window.label).toMatch(/^I pick which day I go\b/i);
	expect(how.window.label.length).toBeGreaterThan(
		"I pick which day I go".length + 5,
	);

	// UI copy uses "plan", never "event".
	expect(how.question).not.toMatch(/\bevent\b/i);
	expect(how.oneDay.label).not.toMatch(/\bevent\b/i);
	expect(how.multiDay.label).not.toMatch(/\bevent\b/i);
	expect(how.window.label).not.toMatch(/\bevent\b/i);

	expect(how.oneDay.checked).toBe(true);
	expect(how.multiDay.checked).toBe(false);
	expect(how.window.checked).toBe(false);
});

test("en 'Un día' se ven Día, Empieza y Termina sin fecha de fin; en las otras dos siguen los cuatro campos", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await pickOption(el, "oneDay");
	for (const name of ["startDate", "startTime", "endTime"]) {
		const input = el.shadowRoot?.querySelector<HTMLElement>(`[name="${name}"]`);
		expect(input).not.toBeNull();
		if (input) expect(isVisible(input)).toBe(true);
	}
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();

	for (const choice of ["multiDay", "window"] as const) {
		await pickOption(el, choice);
		for (const name of ["startDate", "startTime", "endDate", "endTime"]) {
			const input = el.shadowRoot?.querySelector<HTMLElement>(
				`[name="${name}"]`,
			);
			expect(input).not.toBeNull();
			if (input) expect(isVisible(input)).toBe(true);
		}
	}
});

test("la selección inicial sigue las reglas de kind y fechas", async () => {
	const multiDay = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 4),
			kind: "multiDay",
		});
		editor.open = true;
	});
	expect((await readHowControl(multiDay))?.multiDay.checked).toBe(true);
	multiDay.remove();

	const windowEvent = await mount((editor) => {
		editor.event = storedEvent({ kind: "window" });
		editor.open = true;
	});
	expect((await readHowControl(windowEvent))?.window.checked).toBe(true);
	windowEvent.remove();

	const noKindNoDates = await mount((editor) => {
		editor.event = storedEvent({
			startDate: null,
			endDate: null,
			kind: undefined,
		});
		editor.open = true;
	});
	expect((await readHowControl(noKindNoDates))?.oneDay.checked).toBe(true);
	noKindNoDates.remove();

	const noKindSameDay = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4, 18, 0),
			endDate: new Date(2026, 6, 4, 21, 0),
			allDay: false,
			kind: undefined,
		});
		editor.open = true;
	});
	expect((await readHowControl(noKindSameDay))?.oneDay.checked).toBe(true);
	noKindSameDay.remove();

	const noKindMultiDay = await mount((editor) => {
		editor.event = storedEvent({ kind: undefined });
		editor.open = true;
	});
	expect((await readHowControl(noKindMultiDay))?.window.checked).toBe(true);
});

test("elegir un tipo de varios días muestra la fecha de fin y mantiene la opción elegida al alargar el periodo", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	expect((await readHowControl(el))?.oneDay.checked).toBe(true);

	await typeField(el, "startDate", "2026-07-07");
	expect((await readHowControl(el))?.oneDay.checked).toBe(true);
	expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();

	await pickOption(el, "window");
	await typeField(el, "endDate", "2026-07-10");
	const afterSpan = await readHowControl(el);
	expect(afterSpan?.window.checked).toBe(true);
	expect(afterSpan?.oneDay.checked).toBe(false);

	// Picking multiDay and extending the end keeps multiDay selected.
	await pickOption(el, "multiDay");
	await typeField(el, "endDate", "2026-07-12");
	expect((await readHowControl(el))?.multiDay.checked).toBe(true);
});

test("elegir 'Un día' con un periodo de varios días iguala el fin al inicio, avisa bajo el campo y guarda sin kind", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 7),
			endDate: new Date(2026, 6, 10),
			kind: "window",
		});
		editor.open = true;
	});

	const noticesBefore = visibleNoticeTexts(el);
	expect(fieldValue(el, "endDate")).toBe("2026-07-10");

	await pickOption(el, "oneDay");

	expect(fieldValue(el, "endDate")).toBeNull();
	const newNotices = visibleNoticeTexts(el).filter(
		(text) => !noticesBefore.includes(text),
	);
	expect(newNotices.length).toBeGreaterThan(0);
	expect(newNotices.join(" ")).not.toMatch(/\bevent\b/i);

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.kind).toBeUndefined();
	expect(repository.calls[0]?.values.startDate).toEqual(new Date(2026, 6, 7));
	expect(repository.calls[0]?.values.endDate).toEqual(new Date(2026, 6, 7));
});

test("horario y plan solo se muestran en la opción 3 ('Elijo qué día voy')", async () => {
	const el = await mount((editor) => {
		editor.event = storedEvent({ kind: "window" });
		editor.open = true;
	});

	expect(hasPlanFields(el)).toBe(true);
	expect(hasHoursSection(el)).toBe(true);

	await pickOption(el, "multiDay");
	expect(hasPlanFields(el)).toBe(false);
	expect(hasHoursSection(el)).toBe(false);

	await pickOption(el, "window");
	expect(hasPlanFields(el)).toBe(true);
	expect(hasHoursSection(el)).toBe(true);

	await pickOption(el, "oneDay");
	expect(hasPlanFields(el)).toBe(false);
	expect(hasHoursSection(el)).toBe(false);
});

test("guardar un evento guardado sin tocarlo conserva todos sus datos y su kind", async () => {
	const repository = fakeRepository();

	const singleDayEvent = storedEvent({
		id: "e-single",
		title: "Dinner with Ana",
		description: "Bring dessert",
		location: "Home",
		infoUrl: "https://example.com/dinner",
		startDate: new Date(2026, 6, 4, 20, 0),
		endDate: new Date(2026, 6, 4, 23, 0),
		allDay: false,
		kind: undefined,
		tags: ["friends"],
		isPublic: true,
	});
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = singleDayEvent;
		editor.open = true;
	});
	expect((await readHowControl(el))?.oneDay.checked).toBe(true);
	await submitAndWaitForClose(el);
	expect(repository.calls[0]?.values).toMatchObject({
		title: "Dinner with Ana",
		description: "Bring dessert",
		location: "Home",
		infoUrl: "https://example.com/dinner",
		startDate: new Date(2026, 6, 4, 20, 0),
		endDate: new Date(2026, 6, 4, 23, 0),
		allDay: false,
		tags: ["friends"],
		isPublic: true,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();

	const multiDayEvent = storedEvent({
		id: "e-multi",
		title: "Mountain trip",
		description: "Pack boots",
		location: "Pyrenees",
		kind: "multiDay",
		tags: ["travel"],
	});
	el.event = multiDayEvent;
	el.open = true;
	await el.updateComplete;
	expect((await readHowControl(el))?.multiDay.checked).toBe(true);
	await submitAndWaitForClose(el);
	expect(repository.calls[1]?.values).toMatchObject({
		title: "Mountain trip",
		description: "Pack boots",
		location: "Pyrenees",
		kind: "multiDay",
		tags: ["travel"],
	});

	const windowEvent = storedEvent({
		id: "e-window",
		title: "Photo exhibition",
		description: "Main hall",
		location: "Museum",
		kind: "window",
		plannedAt: new Date(2026, 6, 8, 11, 0),
		plannedDurationMin: 90,
		shifts: [SAMPLE_SHIFT],
		closedDays: [new Date(2026, 6, 9)],
		tags: ["art"],
	});
	el.event = windowEvent;
	el.open = true;
	await el.updateComplete;
	expect((await readHowControl(el))?.window.checked).toBe(true);
	await submitAndWaitForClose(el);
	expect(repository.calls[2]?.values).toMatchObject({
		title: "Photo exhibition",
		description: "Main hall",
		location: "Museum",
		kind: "window",
		plannedAt: new Date(2026, 6, 8, 11, 0),
		plannedDurationMin: 90,
		tags: ["art"],
	});
	expect(repository.calls[2]?.values.shifts).toHaveLength(1);
	expect(repository.calls[2]?.values.closedDays).toHaveLength(1);
});

test("las tres opciones se guardan con el kind correspondiente (sin kind, multiDay, window)", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "One day plan");
	await pickOption(el, "oneDay");
	await submitAndWaitForClose(el);
	expect(repository.calls[0]?.values.kind).toBeUndefined();

	el.open = true;
	await el.updateComplete;
	await fillTitle(el, "Multi day plan");
	await pickOption(el, "multiDay");
	await typeField(el, "startDate", "2026-07-07");
	await typeField(el, "endDate", "2026-07-10");
	await submitAndWaitForClose(el);
	expect(repository.calls[1]?.values.kind).toBe("multiDay");

	el.open = true;
	await el.updateComplete;
	await fillTitle(el, "Window plan");
	await pickOption(el, "window");
	await typeField(el, "startDate", "2026-07-07");
	await typeField(el, "endDate", "2026-07-10");
	await submitAndWaitForClose(el);
	expect(repository.calls[2]?.values.kind).toBe("window");
});
