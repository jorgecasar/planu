import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

document.documentElement.classList.add(
	"wa-theme-planu",
	"wa-palette-default",
	"wa-light",
);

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
	radios: RadioOption[];
	oneDay: RadioOption;
	multiDay: RadioOption;
	window: RadioOption;
};

type ControlSnapshot = {
	tag: string;
	name: string;
	label: string;
	value: string;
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

function isBeforeInDom(a: Node, b: Node): boolean {
	return Boolean(
		a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
	);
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
	if (!container || !isVisible(container)) return null;

	await settleRadioGroup(container);
	if (!isVisible(container)) return null;

	const radioEls = [
		...container.querySelectorAll<HTMLElement>('wa-radio, input[type="radio"]'),
	].filter(isVisible);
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

function findChangeTrigger(el: PlanuEventEditor): HTMLElement | null {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return null;

	const buttons = [
		...form.querySelectorAll<HTMLElement>('wa-button, button, [role="button"]'),
	].filter(isVisible);
	const exactButton = buttons.find((node) =>
		/^change$/i.test(normalizedText(node)),
	);
	if (exactButton) return exactButton;

	const summaries = [
		...form.querySelectorAll<HTMLElement>('summary, [slot="summary"]'),
	].filter(isVisible);
	return (
		summaries.find((node) => /\bchange\b/i.test(normalizedText(node))) ?? null
	);
}

function collapsedSummaryText(trigger: HTMLElement): string {
	const summary = trigger.closest<HTMLElement>('summary, [slot="summary"]');
	return normalizedText(summary);
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`);
	if (!input) throw new Error(`Field "${name}" is not in the DOM`);
	await input.updateComplete;
	const inner = input.shadowRoot?.querySelector<
		HTMLInputElement | HTMLTextAreaElement
	>("input, textarea");
	if (inner) {
		inner.value = value;
		inner.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
		inner.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	} else {
		input.value = value;
		input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
		input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	}
	await input.updateComplete;
	await el.updateComplete;
}

function fieldValue(el: PlanuEventEditor, name: string): string | null {
	const input = el.shadowRoot?.querySelector<Updatable>(`[name="${name}"]`);
	return input ? String(input.value ?? "") : null;
}

function controlsBefore(
	el: PlanuEventEditor,
	anchor: HTMLElement,
): ControlSnapshot[] {
	const form = el.shadowRoot?.querySelector("form");
	if (!form) return [];
	const fields = [
		...form.querySelectorAll<Updatable>(
			"wa-input, wa-textarea, input, textarea, select",
		),
	].filter(
		(node) =>
			isVisible(node) && !anchor.contains(node) && isBeforeInDom(node, anchor),
	);
	return fields.map((node) => ({
		tag: node.tagName.toLowerCase(),
		name: node.getAttribute("name") ?? "",
		label:
			node.getAttribute("label")?.trim() ??
			normalizedText(node.querySelector('[slot="label"]')),
		value: String(node.value ?? ""),
	}));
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

test("en plan nuevo, el orden es Título, «¿Cómo es?» y después los campos de fecha y hora", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	const title = el.shadowRoot?.querySelector<HTMLElement>('[name="title"]');
	const how = await readHowControl(el);
	const startDate =
		el.shadowRoot?.querySelector<HTMLElement>('[name="startDate"]');
	const startTime =
		el.shadowRoot?.querySelector<HTMLElement>('[name="startTime"]');
	const endTime = el.shadowRoot?.querySelector<HTMLElement>('[name="endTime"]');

	expect(title).not.toBeNull();
	expect(how).not.toBeNull();
	expect(startDate).not.toBeNull();
	expect(startTime).not.toBeNull();
	expect(endTime).not.toBeNull();
	if (!title || !how || !startDate || !startTime || !endTime) return;

	expect(isBeforeInDom(title, how.container)).toBe(true);
	expect(isBeforeInDom(how.container, startDate)).toBe(true);
	expect(isBeforeInDom(how.container, startTime)).toBe(true);
	expect(isBeforeInDom(how.container, endTime)).toBe(true);

	const titleRect = title.getBoundingClientRect();
	const howRect = how.container.getBoundingClientRect();
	expect(titleRect.bottom).toBeLessThanOrEqual(howRect.top + 1);
	expect(howRect.bottom).toBeLessThanOrEqual(
		startDate.getBoundingClientRect().top + 1,
	);
	expect(howRect.bottom).toBeLessThanOrEqual(
		startTime.getBoundingClientRect().top + 1,
	);
	expect(howRect.bottom).toBeLessThanOrEqual(
		endTime.getBoundingClientRect().top + 1,
	);

	// In multiDay, endDate also appears below the question.
	await pickOption(el, "multiDay");
	const endDate = el.shadowRoot?.querySelector<HTMLElement>('[name="endDate"]');
	expect(endDate).not.toBeNull();
	if (!endDate) return;
	expect(isBeforeInDom(how.container, endDate)).toBe(true);
	expect(how.container.getBoundingClientRect().bottom).toBeLessThanOrEqual(
		endDate.getBoundingClientRect().top + 1,
	);
});

test("elegir otra opción de «¿Cómo es?» solo cambia campos que están por debajo de la pregunta", async () => {
	const el = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "Autumn concert");
	const initialHow = await readHowControl(el);
	expect(initialHow).not.toBeNull();
	if (!initialHow) return;

	const beforeSnapshot = controlsBefore(el, initialHow.container);
	const initialTop = initialHow.container.getBoundingClientRect().top;

	expect(beforeSnapshot).toHaveLength(1);
	expect(beforeSnapshot[0]?.name).toBe("title");

	for (const choice of ["multiDay", "window", "oneDay"] as const) {
		await pickOption(el, choice);
		const how = await readHowControl(el);
		expect(how).not.toBeNull();
		if (!how) return;

		expect(controlsBefore(el, how.container)).toEqual(beforeSnapshot);
		expect(
			Math.abs(how.container.getBoundingClientRect().top - initialTop),
		).toBeLessThanOrEqual(1);

		const howBottom = how.container.getBoundingClientRect().bottom;
		const affectedSelectors = [
			'[name="startDate"]',
			'[name="startTime"]',
			'[name="endDate"]',
			'[name="endTime"]',
			'[name="plannedDate"]',
			'details[data-field="hours"]',
		];
		for (const selector of affectedSelectors) {
			const node = el.shadowRoot?.querySelector<HTMLElement>(selector);
			if (!node || !isVisible(node)) continue;
			expect(isBeforeInDom(how.container, node)).toBe(true);
			expect(node.getBoundingClientRect().top).toBeGreaterThanOrEqual(
				howBottom - 1,
			);
		}
	}
});

test("lo ya escrito en los campos que siguen visibles no se pierde al cambiar de opción", async () => {
	// New plan flow
	const el = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "Book fair");
	await typeField(el, "startDate", "2026-08-10");
	await typeField(el, "startTime", "10:00");
	await typeField(el, "endTime", "14:00");
	await typeField(el, "location", "Retiro Park");
	await typeField(el, "description", "Bring tote bag");

	await pickOption(el, "multiDay");
	expect(fieldValue(el, "title")).toBe("Book fair");
	expect(fieldValue(el, "startDate")).toBe("2026-08-10");
	expect(fieldValue(el, "startTime")).toBe("10:00");
	expect(fieldValue(el, "endTime")).toBe("14:00");
	expect(fieldValue(el, "location")).toBe("Retiro Park");
	expect(fieldValue(el, "description")).toBe("Bring tote bag");

	await typeField(el, "endDate", "2026-08-15");
	await pickOption(el, "window");
	expect(fieldValue(el, "title")).toBe("Book fair");
	expect(fieldValue(el, "startDate")).toBe("2026-08-10");
	expect(fieldValue(el, "startTime")).toBe("10:00");
	expect(fieldValue(el, "endDate")).toBe("2026-08-15");
	expect(fieldValue(el, "endTime")).toBe("14:00");
	expect(fieldValue(el, "location")).toBe("Retiro Park");
	expect(fieldValue(el, "description")).toBe("Bring tote bag");

	await pickOption(el, "oneDay");
	expect(fieldValue(el, "title")).toBe("Book fair");
	expect(fieldValue(el, "startDate")).toBe("2026-08-10");
	expect(fieldValue(el, "startTime")).toBe("10:00");
	expect(fieldValue(el, "endTime")).toBe("14:00");
	expect(fieldValue(el, "location")).toBe("Retiro Park");
	expect(fieldValue(el, "description")).toBe("Bring tote bag");
	el.remove();

	// Edit mode flow: after expanding with "Change", typed values survive option switches.
	const editing = await mount((editor) => {
		editor.event = storedEvent({
			title: "Original title",
			startDate: new Date(2026, 8, 1, 9, 0),
			endDate: new Date(2026, 8, 4, 18, 0),
			allDay: false,
			kind: "multiDay",
		});
		editor.open = true;
	});

	await typeField(editing, "title", "Updated exhibition");
	await typeField(editing, "location", "North wing");
	await typeField(editing, "description", "Meet at the entrance");

	const changeButton = findChangeTrigger(editing);
	expect(changeButton).not.toBeNull();
	if (!changeButton) return;
	changeButton.click();
	await editing.updateComplete;

	await pickOption(editing, "window");
	expect(fieldValue(editing, "title")).toBe("Updated exhibition");
	expect(fieldValue(editing, "startDate")).toBe("2026-09-01");
	expect(fieldValue(editing, "startTime")).toBe("09:00");
	expect(fieldValue(editing, "endDate")).toBe("2026-09-04");
	expect(fieldValue(editing, "endTime")).toBe("18:00");
	expect(fieldValue(editing, "location")).toBe("North wing");
	expect(fieldValue(editing, "description")).toBe("Meet at the entrance");
});

test("al editar, «¿Cómo es?» se muestra plegada con la opción actual y «Cambiar»", async () => {
	const cases: {
		event: StoredEvent;
		expectedLabel: string;
		expectedOption: "oneDay" | "multiDay" | "window";
	}[] = [
		{
			event: storedEvent({
				id: "e-single",
				startDate: new Date(2026, 6, 4, 20, 0),
				endDate: new Date(2026, 6, 4, 23, 0),
				allDay: false,
				kind: undefined,
			}),
			expectedLabel: "One day",
			expectedOption: "oneDay",
		},
		{
			event: storedEvent({
				id: "e-multi",
				kind: "multiDay",
			}),
			expectedLabel: "Several days in a row",
			expectedOption: "multiDay",
		},
		{
			event: storedEvent({
				id: "e-window",
				kind: "window",
			}),
			expectedLabel: "I pick which day I go",
			expectedOption: "window",
		},
	];

	for (const item of cases) {
		const repository = fakeRepository();
		const el = await mount((editor) => {
			setState(editor, "eventRepository", repository);
			setState(editor, "user", { uid: "abc" });
			editor.event = item.event;
			editor.open = true;
		});

		// Collapsed by default while editing: the 3 radios are not visible.
		expect(await readHowControl(el)).toBeNull();

		const trigger = findChangeTrigger(el);
		expect(trigger).not.toBeNull();
		if (!trigger) return;

		const summary = collapsedSummaryText(trigger);
		expect(summary).toContain(item.expectedLabel);
		expect(summary).toMatch(/\bChange\b/i);

		// Positioned between Title and startDate.
		const title = el.shadowRoot?.querySelector<HTMLElement>('[name="title"]');
		const startDate =
			el.shadowRoot?.querySelector<HTMLElement>('[name="startDate"]');
		expect(title).not.toBeNull();
		expect(startDate).not.toBeNull();
		if (title && startDate) {
			expect(isBeforeInDom(title, trigger)).toBe(true);
			expect(isBeforeInDom(trigger, startDate)).toBe(true);
			expect(title.getBoundingClientRect().bottom).toBeLessThanOrEqual(
				trigger.getBoundingClientRect().top + 1,
			);
			expect(trigger.getBoundingClientRect().bottom).toBeLessThanOrEqual(
				startDate.getBoundingClientRect().top + 1,
			);
		}

		// Saving without expanding preserves the event's kind.
		await submitAndWaitForClose(el);
		expect(repository.calls).toHaveLength(1);
		expect(repository.calls[0]?.values.kind).toBe(item.event.kind);

		// Reopening starts collapsed again, and clicking "Change" expands it.
		el.open = true;
		await el.updateComplete;
		expect(await readHowControl(el)).toBeNull();

		const reopenTrigger = findChangeTrigger(el);
		expect(reopenTrigger).not.toBeNull();
		if (!reopenTrigger) return;
		reopenTrigger.click();
		await el.updateComplete;

		const expanded = await readHowControl(el);
		expect(expanded).not.toBeNull();
		if (!expanded) return;
		expect(expanded[item.expectedOption].checked).toBe(true);

		el.remove();
	}
});
