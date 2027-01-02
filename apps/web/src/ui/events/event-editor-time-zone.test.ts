import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import type { PlanuEvent, StoredEvent } from "../../domain/event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

type Field = HTMLElement & {
	value?: string;
	updateComplete?: Promise<unknown>;
};

afterEach(() => {
	document.body.replaceChildren();
});

const base: StoredEvent = {
	id: "e1",
	title: "Summer plan",
	startDate: new Date(2026, 6, 4, 19, 30),
	endDate: new Date(2026, 6, 4, 23, 0),
	allDay: false,
	isPublic: false,
	memberIds: ["abc"],
	roles: {},
	tags: [],
};

async function mount(event?: StoredEvent) {
	const calls: PlanuEvent[] = [];
	const el = document.createElement("planu-event-editor") as PlanuEventEditor;
	Object.assign(el, {
		eventRepository: {
			create: async (values: PlanuEvent) => {
				calls.push(values);
				return { id: "new-id" };
			},
			update: async (_id: string, values: PlanuEvent) => {
				calls.push(values);
			},
		},
		user: { uid: "abc" },
		event,
		open: true,
	});
	document.body.append(el);
	await el.updateComplete;
	return { el, calls };
}

function field(el: PlanuEventEditor, name: string): Field {
	const found = el.shadowRoot?.querySelector<Field>(`[name="${name}"]`);
	if (!found) throw new Error(`Field "${name}" is not in the DOM`);
	return found;
}

async function fill(el: PlanuEventEditor, name: string, value: string) {
	const host = field(el, name);
	await host.updateComplete;
	const inner = host.shadowRoot?.querySelector("input");
	if (!inner) throw new Error(`Field "${name}" has no input`);
	await userEvent.fill(inner, value);
	await el.updateComplete;
}

async function save(el: PlanuEventEditor) {
	const closed = new Promise((resolve) => {
		el.addEventListener("planu-editor-close", resolve, { once: true });
	});
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	await closed;
}

const deviceTimeZone = (): string =>
	new Intl.DateTimeFormat().resolvedOptions().timeZone;

const savedTimeZone = (value: PlanuEvent | undefined): unknown =>
	(value as Record<string, unknown> | undefined)?.["timeZone"];

const withTimeZone = (event: StoredEvent, timeZone: string): StoredEvent =>
	({ ...event, timeZone }) as unknown as StoredEvent;

test("un plan nuevo guarda la zona del dispositivo que lo crea", async () => {
	const { el, calls } = await mount();
	await fill(el, "title", "Summer plan");
	await fill(el, "startDate", "2026-07-04");
	await fill(el, "startTime", "19:30");
	await fill(el, "endTime", "23:00");

	await save(el);

	expect(savedTimeZone(calls[0])).toBe(deviceTimeZone());
});

test("editar un plan no cambia su zona si no cambian fecha ni hora", async () => {
	const event = withTimeZone(base, "Pacific/Auckland");
	const { el, calls } = await mount(event);
	await fill(el, "title", "Renamed plan");

	await save(el);

	expect(savedTimeZone(calls[0])).toBe("Pacific/Auckland");
});

test("editar cambiando fecha u hora en un plan con zona conserva su zona y guarda el instante en esa zona", async () => {
	// 2026-07-04T20:00Z = 2026-07-05 01:30 in Asia/Kolkata (+05:30).
	// 2026-07-04T22:00Z = 2026-07-05 03:30 in Asia/Kolkata (+05:30).
	const event = withTimeZone(
		{
			...base,
			startDate: new Date(Date.UTC(2026, 6, 4, 20, 0, 0)),
			endDate: new Date(Date.UTC(2026, 6, 4, 22, 0, 0)),
			allDay: false,
		},
		"Asia/Kolkata",
	);
	const { el, calls } = await mount(event);
	await fill(el, "startTime", "02:00");

	await save(el);

	expect(savedTimeZone(calls[0])).toBe("Asia/Kolkata");
	expect(calls[0]?.startDate?.getTime()).toBe(Date.UTC(2026, 6, 4, 20, 30, 0));
	expect(calls[0]?.endDate?.getTime()).toBe(Date.UTC(2026, 6, 4, 22, 0, 0));
});

test("el editor muestra las fechas y horas en la zona del plan y dice cuál es", async () => {
	// 2026-07-04T20:00Z = 2026-07-05 01:30 in Asia/Kolkata (+05:30).
	// 2026-07-04T22:00Z = 2026-07-05 03:30 in Asia/Kolkata (+05:30).
	const event = withTimeZone(
		{
			...base,
			startDate: new Date(Date.UTC(2026, 6, 4, 20, 0, 0)),
			endDate: new Date(Date.UTC(2026, 6, 4, 22, 0, 0)),
			allDay: false,
		},
		"Asia/Kolkata",
	);
	const { el } = await mount(event);

	expect(field(el, "startDate").value).toBe("2026-07-05");
	expect(field(el, "startTime").value).toBe("01:30");
	expect(field(el, "endTime").value).toBe("03:30");
	expect(el.shadowRoot?.textContent).toContain("Asia/Kolkata");
});

test("guardar sin tocar fechas desde otra zona no cambia inicio, fin ni día elegido", async () => {
	// All-day window plan in Asia/Kolkata (+05:30):
	// 2026-07-05 00:00 IST = 2026-07-04T18:30Z
	// 2026-07-10 00:00 IST = 2026-07-09T18:30Z
	// Chosen day 2026-07-06 19:30 IST = 2026-07-06T14:00Z
	const startDate = new Date(Date.UTC(2026, 6, 4, 18, 30, 0));
	const endDate = new Date(Date.UTC(2026, 6, 9, 18, 30, 0));
	const plannedAt = new Date(Date.UTC(2026, 6, 6, 14, 0, 0));
	const event = withTimeZone(
		{
			...base,
			kind: "window",
			allDay: true,
			startDate,
			endDate,
			plannedAt,
			plannedDurationMin: 90,
		},
		"Asia/Kolkata",
	);
	const { el, calls } = await mount(event);
	await fill(el, "title", "Renamed window plan");

	await save(el);

	expect(calls[0]?.startDate?.getTime()).toBe(startDate.getTime());
	expect(calls[0]?.endDate?.getTime()).toBe(endDate.getTime());
	expect(calls[0]?.plannedAt?.getTime()).toBe(plannedAt.getTime());
	expect(savedTimeZone(calls[0])).toBe("Asia/Kolkata");
});

test("un plan con zona inválida se comporta como uno sin zona", async () => {
	const event = withTimeZone(base, "Not/A_Zone");
	const { el, calls } = await mount(event);

	expect(el.shadowRoot?.textContent).not.toContain("Not/A_Zone");

	await fill(el, "startDate", "2026-07-05");
	await save(el);

	expect(savedTimeZone(calls[0])).toBe(deviceTimeZone());
});

test("un plan sin zona se lee y se edita como antes y no gana zona si no cambian fecha ni hora", async () => {
	const { el, calls } = await mount(base);
	await fill(el, "title", "Renamed plan");

	await save(el);

	expect(savedTimeZone(calls[0])).toBeUndefined();
	expect("timeZone" in ((calls[0] as object | undefined) ?? {})).toBe(false);

	const changed = await mount(base);
	await fill(changed.el, "startDate", "2026-07-05");
	await save(changed.el);

	expect(savedTimeZone(changed.calls[0])).toBe(deviceTimeZone());
});
