import { afterEach, expect, test } from "vitest";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type Field = HTMLElement & {
	value?: string | null;
	validity?: ValidityState;
	validationMessage?: string;
	updateComplete?: Promise<unknown>;
};

const PLAN_FIELDS = [
	"plannedDate",
	"plannedTime",
	"plannedDurationMin",
] as const;
type PlanField = (typeof PLAN_FIELDS)[number];

afterEach(() => {
	document.body.replaceChildren();
});

function fakeRepository() {
	const calls: { values: PlanuEvent; id?: string }[] = [];
	return {
		calls,
		create: async (values: PlanuEvent) => {
			calls.push({ values });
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
		kind: "window",
		isPublic: false,
		memberIds: ["abc"],
		roles: {},
		tags: [],
		...overrides,
	};
}

const planned = () =>
	storedEvent({
		plannedAt: new Date(2026, 6, 8, 18, 30),
		plannedDurationMin: 90,
	});

async function mount(event: StoredEvent) {
	const repository = fakeRepository();
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	const internals = el as unknown as Record<string, unknown>;
	internals["eventRepository"] = repository;
	internals["user"] = { uid: "abc" };
	el.event = event;
	el.open = true;
	document.body.append(el);
	await settle(el);
	return { el, repository };
}

function field(el: PlanuEventEditor, name: string): Field | null {
	return el.shadowRoot?.querySelector<Field>(`[name="${name}"]`) ?? null;
}

async function settle(el: PlanuEventEditor): Promise<void> {
	await el.updateComplete;
	for (const node of el.shadowRoot?.querySelectorAll<Field>("[name]") ?? []) {
		await node.updateComplete;
	}
	await el.updateComplete;
}

function planValues(el: PlanuEventEditor) {
	return Object.fromEntries(
		PLAN_FIELDS.map((name) => {
			const node = field(el, name);
			return [name, node ? String(node.value ?? "") : null];
		}),
	) as Record<PlanField, string | null>;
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
	const radio = el.shadowRoot?.querySelector<Field>(
		`wa-radio[value="${value}"], input[type="radio"][value="${value}"]`,
	);
	if (!radio) throw new Error("Kind question is not shown");
	radio.click();
	await radio.closest<Field>("wa-radio-group")?.updateComplete;
	// WaRadioGroup dispatches input and change from a microtask.
	await Promise.resolve();
	await settle(el);
}

/** Submits and gives the save, or its rejection, time to happen. */
async function submit(el: PlanuEventEditor): Promise<void> {
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	await new Promise((resolve) => setTimeout(resolve, 100));
	await settle(el);
}

/** The error on screen: the form's alert, or a plan field's native one. */
function shownError(el: PlanuEventEditor): string {
	const alert = el.shadowRoot
		?.querySelector('[role="alert"]')
		?.textContent?.trim();
	if (alert) return alert;
	const invalid = PLAN_FIELDS.map((name) => field(el, name)).find(
		(node) => node?.validity?.valid === false,
	);
	return invalid?.validationMessage ?? "";
}

function removeButton(el: PlanuEventEditor): HTMLElement | undefined {
	return [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	].find((button) => button.textContent?.trim() === "Remove plan");
}

function bounds(el: PlanuEventEditor) {
	const day = field(el, "plannedDate");
	return { min: day?.getAttribute("min"), max: day?.getAttribute("max") };
}

test("en window se ofrecen día, hora y duración de 2 h por defecto", async () => {
	const { el } = await mount(storedEvent());

	expect(field(el, "plannedDate")?.getAttribute("type")).toBe("date");
	expect(field(el, "plannedTime")?.getAttribute("type")).toBe("time");
	expect(planValues(el)).toEqual({
		plannedDate: "",
		plannedTime: "",
		plannedDurationMin: "120",
	});
});

test("un evento de varios días sin kind se trata como window y ofrece el plan", async () => {
	const { el } = await mount(storedEvent({ kind: undefined }));

	expect(field(el, "plannedDate")).not.toBeNull();
	expect(field(el, "plannedTime")).not.toBeNull();
	expect(field(el, "plannedDurationMin")).not.toBeNull();
});

test("el día del plan está acotado al periodo y sigue sus cambios", async () => {
	const { el } = await mount(storedEvent());

	expect(bounds(el)).toEqual({ min: "2026-07-07", max: "2026-07-10" });

	await typeField(el, "endDate", "2026-07-12");
	expect(bounds(el)).toEqual({ min: "2026-07-07", max: "2026-07-12" });

	await typeField(el, "startDate", "2026-07-09");
	expect(bounds(el)).toEqual({ min: "2026-07-09", max: "2026-07-12" });
});

test("día y hora escritos se guardan como plan de 120 minutos", async () => {
	const { el, repository } = await mount(storedEvent());
	expect(field(el, "plannedDate")).not.toBeNull();
	if (!field(el, "plannedDate")) return;

	// The last day of the period, late: the bound is the day, not its midnight.
	await typeField(el, "plannedDate", "2026-07-10");
	await typeField(el, "plannedTime", "23:00");
	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2026, 6, 10, 23, 0),
	);
	expect(repository.calls[0]?.values.plannedDurationMin).toBe(120);
});

test("la duración se puede editar", async () => {
	const { el, repository } = await mount(storedEvent());
	expect(field(el, "plannedDurationMin")).not.toBeNull();
	if (!field(el, "plannedDurationMin")) return;

	await typeField(el, "plannedDate", "2026-07-07");
	await typeField(el, "plannedTime", "09:15");
	await typeField(el, "plannedDurationMin", "45");
	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2026, 6, 7, 9, 15),
	);
	expect(repository.calls[0]?.values.plannedDurationMin).toBe(45);
});

test("al editar se muestra el plan guardado y se conserva al guardar", async () => {
	const { el, repository } = await mount(planned());

	expect(planValues(el)).toEqual({
		plannedDate: "2026-07-08",
		plannedTime: "18:30",
		plannedDurationMin: "90",
	});

	await submit(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.plannedAt).toEqual(
		new Date(2026, 6, 8, 18, 30),
	);
	expect(repository.calls[0]?.values.plannedDurationMin).toBe(90);
});

test("sin día ni hora se guarda sin plan ni duración", async () => {
	const { el, repository } = await mount(storedEvent());
	expect(field(el, "plannedDurationMin")).not.toBeNull();

	await submit(el);

	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.plannedAt).toBeUndefined();
	expect(repository.calls[0]?.values.plannedDurationMin).toBeUndefined();
});

test("Quitar plan vacía los campos y guarda sin plan", async () => {
	const { el, repository } = await mount(planned());
	const button = removeButton(el);
	expect(button).toBeDefined();
	if (!button) return;

	button.click();
	await settle(el);
	expect(planValues(el)).toEqual({
		plannedDate: "",
		plannedTime: "",
		plannedDurationMin: "120",
	});

	await submit(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.plannedAt).toBeUndefined();
	expect(repository.calls[0]?.values.plannedDurationMin).toBeUndefined();
});

test("cambiar a multiDay elimina el plan", async () => {
	const { el, repository } = await mount(planned());
	expect(field(el, "plannedDate")).not.toBeNull();
	if (!field(el, "plannedDate")) return;

	await chooseKind(el, "multiDay");
	expect(planValues(el)).toEqual({
		plannedDate: null,
		plannedTime: null,
		plannedDurationMin: null,
	});
	expect(removeButton(el)).toBeUndefined();

	// Back to window: the plan is gone, not merely hidden.
	await chooseKind(el, "window");
	expect(planValues(el)).toEqual({
		plannedDate: "",
		plannedTime: "",
		plannedDurationMin: "120",
	});

	await chooseKind(el, "multiDay");
	await submit(el);
	expect(repository.calls).toHaveLength(1);
	expect(repository.calls[0]?.values.kind).toBe("multiDay");
	expect(repository.calls[0]?.values.plannedAt).toBeUndefined();
	expect(repository.calls[0]?.values.plannedDurationMin).toBeUndefined();
});

test.each([
	["antes", "2026-07-06"],
	["después", "2026-07-11"],
])("un día %s del periodo muestra error y no guarda", async (_, day) => {
	const { el, repository } = await mount(storedEvent());
	expect(field(el, "plannedDate")).not.toBeNull();
	if (!field(el, "plannedDate")) return;

	await typeField(el, "plannedDate", day);
	await typeField(el, "plannedTime", "18:00");
	await submit(el);

	expect(shownError(el)).not.toBe("");
	expect(repository.calls).toHaveLength(0);
});

test("acortar el periodo dejando fuera el día planeado muestra error", async () => {
	const { el, repository } = await mount(planned());
	expect(field(el, "plannedDate")).not.toBeNull();
	if (!field(el, "plannedDate")) return;

	await typeField(el, "startDate", "2026-07-09");
	await submit(el);

	expect(shownError(el)).not.toBe("");
	expect(repository.calls).toHaveLength(0);
});

test("un día sin hora muestra error y no guarda", async () => {
	const { el, repository } = await mount(storedEvent());
	expect(field(el, "plannedDate")).not.toBeNull();
	if (!field(el, "plannedDate")) return;

	await typeField(el, "plannedDate", "2026-07-08");
	await submit(el);

	expect(shownError(el)).not.toBe("");
	expect(repository.calls).toHaveLength(0);
});
