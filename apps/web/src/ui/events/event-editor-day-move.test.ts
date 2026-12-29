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

const saved: StoredEvent = {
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

/** Types into the native control, so the events are the browser's own. */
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

function expectDay(values: PlanuEvent | undefined, day: number) {
	expect(values).toMatchObject({
		startDate: new Date(2026, 6, day, 19, 30),
		endDate: new Date(2026, 6, day, 23, 0),
		allDay: false,
	});
	expect(values?.kind).toBeUndefined();
}

for (const [move, day] of [
	["adelantar", 1],
	["atrasar", 9],
] as const) {
	test(`en un plan de un día guardado, ${move} el día mantiene 'Un día' y las horas`, async () => {
		const { el, calls } = await mount(saved);

		await fill(el, "startDate", `2026-07-0${day}`);

		expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
		expect(field(el, "startDate").value).toBe(`2026-07-0${day}`);
		await save(el);
		expectDay(calls[0], day);
	});

	test(`en un plan nuevo, ${move} el día mantiene 'Un día' y las horas`, async () => {
		const { el, calls } = await mount();
		await fill(el, "title", "Summer plan");
		await fill(el, "startDate", "2026-07-04");
		await fill(el, "startTime", "19:30");
		await fill(el, "endTime", "23:00");

		await fill(el, "startDate", `2026-07-0${day}`);

		expect(el.shadowRoot?.querySelector('[name="endDate"]')).toBeNull();
		await save(el);
		expectDay(calls[0], day);
	});
}
