/**
 * HU-1269: each save error is shown next to the field that causes it, and
 * submitting with a field error moves focus to that control. Errors with no
 * field (offline, save failure) stay in the callout by the buttons.
 */

import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type FieldControl = HTMLElement & {
	value?: string | null;
	checked?: boolean;
	updateComplete?: Promise<unknown>;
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

function storedEvent(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "Winter exhibition",
		startDate: new Date(2027, 0, 4),
		endDate: new Date(2027, 0, 15),
		allDay: true,
		kind: "window",
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	const controls = el.shadowRoot?.querySelectorAll<FieldControl>(
		"wa-input, wa-button, wa-textarea, wa-checkbox, wa-radio, wa-radio-group, wa-details",
	);
	for (const node of controls ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

async function mount(setup: (el: PlanuEventEditor) => void) {
	const repository = fakeRepository();
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = repository;
	internals["user"] = { uid: "abc" };
	setup(el);
	document.body.append(el);
	await settle(el);
	return { el, repository };
}

function field(el: PlanuEventEditor, name: string): FieldControl | null {
	return el.shadowRoot?.querySelector<FieldControl>(`[name="${name}"]`) ?? null;
}

async function typeField(
	el: PlanuEventEditor,
	name: string,
	value: string,
): Promise<void> {
	const input = field(el, name);
	if (!input) throw new Error(`Field "${name}" is not in the DOM`);
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	await settle(el);
}

async function chooseKind(
	el: PlanuEventEditor,
	value: "multiDay" | "window",
): Promise<void> {
	const radio = el.shadowRoot?.querySelector<FieldControl>(
		`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
	);
	if (!radio) throw new Error("Kind question is not shown");
	radio.click();
	await radio.closest<FieldControl>("wa-radio-group")?.updateComplete;
	await Promise.resolve();
	await settle(el);
}

function submit(el: PlanuEventEditor): void {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	// Bypass native constraint validation so schema/logic errors run.
	form.dispatchEvent(
		new SubmitEvent("submit", { bubbles: true, cancelable: true }),
	);
}

async function submitAndSettle(el: PlanuEventEditor): Promise<void> {
	submit(el);
	await settle(el);
	await new Promise((resolve) => setTimeout(resolve, 0));
	await settle(el);
}

async function requestSubmitAndSettle(el: PlanuEventEditor): Promise<void> {
	const form = el.shadowRoot?.querySelector("form") as HTMLFormElement;
	// Trigger native constraint validation the same way clicking Save does.
	form.requestSubmit();
	await settle(el);
	await new Promise((resolve) => setTimeout(resolve, 0));
	await settle(el);
}

function fieldError(el: PlanuEventEditor, name: string): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			`[data-field-error="${name}"][role="alert"]`,
		) ?? null
	);
}

function globalError(el: PlanuEventEditor): HTMLElement | null {
	return (
		el.shadowRoot?.querySelector<HTMLElement>(
			'wa-callout[variant="danger"][role="alert"]',
		) ?? null
	);
}

test("un error de título se muestra junto al campo y no en el aviso global", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "ab");
	await submitAndSettle(el);

	const error = fieldError(el, "title");
	expect(error).not.toBeNull();
	expect(error?.textContent?.trim().length).toBeGreaterThan(0);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);

	el.remove();
});

test("al enviar con error de título el foco queda en el campo título", async () => {
	const { el } = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "ab");
	// Move focus away so the assertion proves submit moved it.
	(
		el.shadowRoot?.querySelector("[data-cancel]") as HTMLElement | null
	)?.focus();
	await submitAndSettle(el);

	const focused = el.shadowRoot?.activeElement as HTMLElement | null;
	expect(focused?.getAttribute("name")).toBe("title");

	el.remove();
});

test("un error de enlace se muestra junto al campo infoUrl", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "Feria");
	await typeField(el, "infoUrl", "ftp://example.com");
	await submitAndSettle(el);

	const error = fieldError(el, "infoUrl");
	expect(error).not.toBeNull();
	expect(error?.textContent?.trim().length).toBeGreaterThan(0);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);

	el.remove();
});

test("un error de fecha (inicio sin fin) se muestra junto al campo de fin", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	await typeField(el, "title", "Feria");
	await chooseKind(el, "multiDay");
	await typeField(el, "startDate", "2027-01-04");
	await typeField(el, "endDate", "");
	await submitAndSettle(el);

	const error = fieldError(el, "endDate");
	expect(error).not.toBeNull();
	expect(error?.textContent?.trim().length).toBeGreaterThan(0);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);

	el.remove();
});

test("el error del plan sin hora se muestra junto al plan y el foco va al día", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent();
		editor.open = true;
	});

	await settle(el);
	await typeField(el, "plannedDate", "2027-01-06");
	// leave plannedTime empty
	await submitAndSettle(el);

	const planError =
		fieldError(el, "plannedDate") ??
		fieldError(el, "plannedTime") ??
		fieldError(el, "plannedAt");
	expect(planError).not.toBeNull();
	expect(planError?.textContent?.trim().length).toBeGreaterThan(0);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);

	const focused = el.shadowRoot?.activeElement as HTMLElement | null;
	const focusedName = focused?.getAttribute("name");
	expect(focusedName === "plannedDate" || focusedName === "plannedTime").toBe(
		true,
	);

	el.remove();
});

test("un error de horas se muestra junto a la sección de horas y la revela", async () => {
	const { el, repository } = await mount((editor) => {
		editor.event = storedEvent();
		editor.open = true;
	});

	await settle(el);
	// Add a shift but leave it incomplete
	const add = el.shadowRoot?.querySelector<FieldControl>("[data-add-shift]");
	if (!add) throw new Error("No add-shift button");
	add.click();
	await settle(el);

	// Fill only partial fields to trigger hours validation error
	const start = el.shadowRoot?.querySelector<FieldControl>(
		'[data-shift] [name="shiftStartDate"], [data-shift-start]',
	);
	if (start) {
		start.value = "2027-01-05";
		start.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
		start.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
		await settle(el);
	}

	await submitAndSettle(el);

	const hoursError = fieldError(el, "hours") ?? fieldError(el, "shifts");
	expect(hoursError).not.toBeNull();
	expect(hoursError?.textContent?.trim().length).toBeGreaterThan(0);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);
	const hoursSection = el.shadowRoot?.querySelector(
		'details[data-field="hours"], details[data-field="shifts"]',
	);
	if (hoursSection) {
		expect((hoursSection as HTMLDetailsElement).open).toBe(true);
	}

	el.remove();
});

test("un error sin campo (sin conexión al crear) sigue en el aviso junto a los botones", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
		(editor as unknown as Record<string, unknown>)["connectivity"] = {
			online: () => false,
			subscribe: () => () => {},
		};
	});

	await typeField(el, "title", "Feria");
	await submitAndSettle(el);

	expect(globalError(el)).not.toBeNull();
	expect(globalError(el)?.textContent?.trim().length).toBeGreaterThan(0);
	// No field-specific error for a global/offline problem.
	expect(el.shadowRoot?.querySelector("[data-field-error]")).toBeNull();
	expect(repository.calls).toHaveLength(0);

	el.remove();
});

test("guardar con el título vacío muestra el error tras el campo, mueve el foco y suprime la burbuja nativa", async () => {
	const { el, repository } = await mount((editor) => {
		editor.open = true;
	});

	const title = field(el, "title");
	expect(title).not.toBeNull();
	const invalidEvents: Event[] = [];
	title?.addEventListener("invalid", (event) => {
		invalidEvents.push(event);
	});

	// Move focus away so the assertion proves submit moved it back to title.
	(
		el.shadowRoot?.querySelector("[data-cancel]") as HTMLElement | null
	)?.focus();

	await requestSubmitAndSettle(el);

	const error = fieldError(el, "title");
	expect(error).not.toBeNull();
	expect(error?.textContent?.trim().length).toBeGreaterThan(0);
	expect(title?.nextElementSibling).toBe(error);
	expect(globalError(el)).toBeNull();
	expect(repository.calls).toHaveLength(0);

	const focused = el.shadowRoot?.activeElement as HTMLElement | null;
	expect(focused?.getAttribute("name")).toBe("title");

	expect(invalidEvents).toHaveLength(1);
	expect(invalidEvents[0]?.defaultPrevented).toBe(true);

	el.remove();
});
