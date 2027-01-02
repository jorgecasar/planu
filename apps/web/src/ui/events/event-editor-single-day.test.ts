import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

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
	oneDay: RadioOption;
	multiDay: RadioOption;
	window: RadioOption;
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
		oneDay,
		multiDay,
		window: windowOpt,
	};
}

async function pickHow(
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

function queryField(el: PlanuEventEditor, name: string): Updatable | null {
	return el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`) ?? null;
}

function fieldLabel(el: PlanuEventEditor, name: string): string {
	const input = queryField(el, name);
	if (!input) return "";
	return (
		input.getAttribute("label")?.trim() ||
		normalizedText(input.querySelector('[slot="label"]')) ||
		""
	);
}

function fieldValue(el: PlanuEventEditor, name: string): string | null {
	const input = queryField(el, name);
	return input ? String(input.value ?? "") : null;
}

async function fillTitle(el: PlanuEventEditor, value: string): Promise<void> {
	const host = queryField(el, "title");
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
	const input = queryField(el, name);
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

/**
 * Collects visible hint text under the end-time field or inside the When block.
 * Accepts either a `wa-input` hint attribute/slot or a companion text element.
 */
function whenHints(el: PlanuEventEditor): string[] {
	const hints: string[] = [];
	const endTime = queryField(el, "endTime");
	if (endTime) {
		const attrHint = endTime.getAttribute("hint")?.trim();
		if (attrHint) hints.push(attrHint);
		const slotHint = normalizedText(endTime.querySelector('[slot="hint"]'));
		if (slotHint) hints.push(slotHint);
		const shadowHint =
			endTime.shadowRoot?.querySelector<HTMLElement>('[part="hint"]');
		if (shadowHint && isVisible(shadowHint)) {
			const text = normalizedText(shadowHint);
			if (text && !hints.includes(text)) hints.push(text);
		}
	}

	const whenFieldset = el.shadowRoot?.querySelector(
		"form fieldset:not(fieldset fieldset)",
	);
	if (whenFieldset) {
		const candidates = [
			...whenFieldset.querySelectorAll<HTMLElement>(
				'[role="status"], small, p, wa-callout',
			),
		];
		for (const node of candidates) {
			if (!isVisible(node)) continue;
			const text = normalizedText(node);
			if (text && !hints.includes(text)) hints.push(text);
		}
	}
	return hints;
}

test("con 'Un día' se ven Día, Empieza y Termina, sin fecha de fin", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	expect((await readHowControl(el))?.oneDay.checked).toBe(true);

	const startDate = queryField(el, "startDate");
	const startTime = queryField(el, "startTime");
	const endTime = queryField(el, "endTime");
	const endDate = queryField(el, "endDate");

	expect(startDate).not.toBeNull();
	expect(startTime).not.toBeNull();
	expect(endTime).not.toBeNull();
	expect(endDate).toBeNull();

	expect(startDate?.getAttribute("type")).toBe("date");
	expect(startTime?.getAttribute("type")).toBe("time");
	expect(endTime?.getAttribute("type")).toBe("time");

	if (startDate) expect(isVisible(startDate)).toBe(true);
	if (startTime) expect(isVisible(startTime)).toBe(true);
	if (endTime) expect(isVisible(endTime)).toBe(true);

	expect(fieldLabel(el, "startDate")).toBe("Day");
	expect(fieldLabel(el, "startTime")).toBe("Starts");
	expect(fieldLabel(el, "endTime")).toBe("Ends");
	expect(whenHints(el)).toEqual([]);
});

test("con 'Un día', guardar solo con día guarda el fin ese mismo día sin kind", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Cinema night");
	await typeField(el, "startDate", "2026-07-04");
	expect(queryField(el, "endDate")).toBeNull();

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4),
		endDate: new Date(2026, 6, 4),
		allDay: true,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("con 'Un día', guardar con día y horas del mismo día guarda inicio y fin ese mismo día", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Dinner with friends");
	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "19:30");
	await typeField(el, "endTime", "23:00");

	expect(queryField(el, "endDate")).toBeNull();
	expect(whenHints(el).join(" ")).not.toMatch(/next day|day after/i);

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4, 19, 30),
		endDate: new Date(2026, 6, 4, 23, 0),
		allDay: false,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("con 'Un día', una hora de fin anterior a la de inicio significa el día siguiente y se avisa bajo el campo", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Late concert");
	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "22:00");
	await typeField(el, "endTime", "02:00");

	expect(queryField(el, "endDate")).toBeNull();
	expect(fieldValue(el, "endTime")).toBe("02:00");
	expect(queryField(el, "endTime")?.getAttribute("min")).toBeNull();

	const hints = whenHints(el);
	expect(hints.length).toBeGreaterThan(0);
	expect(hints.join(" ")).toMatch(/next day|day after|following day/i);
	expect(hints.join(" ")).not.toMatch(/\bevent\b/i);

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4, 22, 0),
		endDate: new Date(2026, 6, 5, 2, 0),
		allDay: false,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("el aviso de día siguiente desaparece si la hora de fin deja de ser anterior y cruza bien de año", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "New Year party");
	await typeField(el, "startDate", "2026-12-31");
	await typeField(el, "startTime", "23:00");
	await typeField(el, "endTime", "01:30");

	expect(whenHints(el).join(" ")).toMatch(/next day|day after|following day/i);

	await typeField(el, "endTime", "23:45");
	expect(whenHints(el).join(" ")).not.toMatch(
		/next day|day after|following day/i,
	);

	await typeField(el, "endTime", "01:30");
	expect(whenHints(el).join(" ")).toMatch(/next day|day after|following day/i);

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 11, 31, 23, 0),
		endDate: new Date(2027, 0, 1, 1, 30),
		allDay: false,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("en 'Un día', poner hora de inicio a las 23:30 pone el fin automático a las 00:30 con aviso de día siguiente", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.open = true;
	});

	await fillTitle(el, "Midnight toast");
	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "23:30");

	expect(queryField(el, "endDate")).toBeNull();
	expect(fieldValue(el, "endTime")).toBe("00:30");
	expect(whenHints(el).join(" ")).toMatch(/next day|day after|following day/i);

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: new Date(2026, 6, 4, 23, 30),
		endDate: new Date(2026, 6, 5, 0, 30),
		allDay: false,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("un evento guardado sin kind que acaba pasada la medianoche se abre como 'Un día', avisa y al guardar sin tocar conserva todo", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = storedEvent({
			id: "e-night",
			title: "Night gig",
			description: "Doors at 21:30",
			location: "Club",
			infoUrl: "https://example.com/gig",
			startDate: new Date(2026, 6, 4, 22, 0),
			endDate: new Date(2026, 6, 5, 2, 0),
			allDay: false,
			kind: undefined,
			tags: ["music"],
			isPublic: true,
		});
		editor.open = true;
	});

	expect((await readHowControl(el))?.oneDay.checked).toBe(true);
	expect(queryField(el, "endDate")).toBeNull();
	expect(fieldValue(el, "startDate")).toBe("2026-07-04");
	expect(fieldValue(el, "startTime")).toBe("22:00");
	expect(fieldValue(el, "endTime")).toBe("02:00");
	expect(whenHints(el).join(" ")).toMatch(/next day|day after|following day/i);

	await submitAndWaitForClose(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		title: "Night gig",
		description: "Doors at 21:30",
		location: "Club",
		infoUrl: "https://example.com/gig",
		startDate: new Date(2026, 6, 4, 22, 0),
		endDate: new Date(2026, 6, 5, 2, 0),
		allDay: false,
		tags: ["music"],
		isPublic: true,
	});
	expect(repository.calls[0]?.values.kind).toBeUndefined();
});

test("un evento guardado sin kind de dos días completos o de 24 h o más no se abre como 'Un día'", async () => {
	const twoAllDays = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4),
			endDate: new Date(2026, 6, 5),
			allDay: true,
			kind: undefined,
		});
		editor.open = true;
	});
	expect((await readHowControl(twoAllDays))?.window.checked).toBe(true);
	expect(fieldValue(twoAllDays, "endDate")).toBe("2026-07-05");
	twoAllDays.remove();

	const overOneDayTimed = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4, 10, 0),
			endDate: new Date(2026, 6, 5, 18, 0),
			allDay: false,
			kind: undefined,
		});
		editor.open = true;
	});
	expect((await readHowControl(overOneDayTimed))?.window.checked).toBe(true);
	expect(fieldValue(overOneDayTimed, "endDate")).toBe("2026-07-05");
	overOneDayTimed.remove();

	const twoNightsLater = await mount((editor) => {
		editor.event = storedEvent({
			startDate: new Date(2026, 6, 4, 22, 0),
			endDate: new Date(2026, 6, 6, 2, 0),
			allDay: false,
			kind: undefined,
		});
		editor.open = true;
	});
	expect((await readHowControl(twoNightsLater))?.window.checked).toBe(true);
	expect(fieldValue(twoNightsLater, "endDate")).toBe("2026-07-06");
});

test("'Varios días seguidos' y 'Elijo qué día voy' mantienen los cuatro campos y sus etiquetas habituales", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	for (const choice of ["multiDay", "window"] as const) {
		await pickHow(el, choice);
		for (const name of ["startDate", "startTime", "endDate", "endTime"]) {
			const input = queryField(el, name);
			expect(input).not.toBeNull();
			if (input) expect(isVisible(input)).toBe(true);
		}
		expect(fieldLabel(el, "startDate")).toBe("Start date");
		expect(fieldLabel(el, "startTime")).toBe("Start time");
		expect(fieldLabel(el, "endDate")).toBe("End date");
		expect(fieldLabel(el, "endTime")).toBe("End time");
	}

	await pickHow(el, "oneDay");
	expect(queryField(el, "endDate")).toBeNull();
	expect(fieldLabel(el, "startDate")).toBe("Day");
	expect(fieldLabel(el, "startTime")).toBe("Starts");
	expect(fieldLabel(el, "endTime")).toBe("Ends");
});

test("pasar de 'Un día' con hora pasada la medianoche a 'Varios días seguidos' muestra la fecha de fin del día siguiente", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "startDate", "2026-07-04");
	await typeField(el, "startTime", "22:00");
	await typeField(el, "endTime", "02:00");
	expect(whenHints(el).join(" ")).toMatch(/next day|day after|following day/i);

	await pickHow(el, "multiDay");

	expect(fieldValue(el, "startDate")).toBe("2026-07-04");
	expect(fieldValue(el, "endDate")).toBe("2026-07-05");
	expect(fieldValue(el, "endTime")).toBe("02:00");
	expect(whenHints(el).join(" ")).not.toMatch(
		/next day|day after|following day/i,
	);
});

test("en 'Un día', vaciar el día limpia también las horas y permite guardar sin fecha", async () => {
	const repository = fakeRepository();
	const el = await mount((editor) => {
		setState(editor, "eventRepository", repository);
		setState(editor, "user", { uid: "abc" });
		editor.event = storedEvent();
		editor.open = true;
	});

	expect(queryField(el, "endDate")).toBeNull();

	const whenFieldset = el.shadowRoot?.querySelector(
		"form fieldset:not(fieldset fieldset)",
	);
	const clearButton = [
		...(whenFieldset?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((button) => isVisible(button));
	expect(clearButton).toBeDefined();
	clearButton?.click();
	await el.updateComplete;

	expect(fieldValue(el, "startDate")).toBe("");
	expect(fieldValue(el, "startTime")).toBe("");
	expect(fieldValue(el, "endTime")).toBe("");

	await submitAndWaitForClose(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values).toMatchObject({
		startDate: null,
		endDate: null,
		allDay: true,
	});
});
