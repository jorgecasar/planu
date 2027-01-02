import { expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import type { HomeSections } from "../../domain/home-sections.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";

const event = (title: string, startDate: Date | null = null): StoredEvent => ({
	id: title,
	title,
	description: "",
	location: "",
	startDate,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
});

const groups = (
	overrides: Partial<HomeSections<StoredEvent>> = {},
): HomeSections<StoredEvent> => ({
	byMonth: [],
	anytime: [],
	undated: [],
	past: [],
	...overrides,
});

const june = (...events: StoredEvent[]) => [
	{ month: new Date(2026, 5), events },
];

async function mount(
	setup: (el: PlanuEventGroups) => void,
): Promise<PlanuEventGroups> {
	const el = document.createElement("planu-event-groups") as PlanuEventGroups;
	setup(el);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const dayDates = (el: PlanuEventGroups) =>
	[...(el.shadowRoot?.querySelectorAll(".day-date") ?? [])].map(
		(date) => date.textContent?.replace(/\s+/g, " ").trim() ?? "",
	);

const cards = (el: PlanuEventGroups) =>
	el.shadowRoot?.querySelectorAll("planu-event-card") ?? [];

// ── HU-806: fecha fija a la izquierda, eventos agrupados por día ─────────

test("los eventos de un mismo día comparten una sola fecha fija a la izquierda", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: june(
				event("Uno", new Date(2026, 5, 12)),
				event("Dos", new Date(2026, 5, 12)),
			),
		});
	});

	expect(dayDates(el)).toHaveLength(1);
	const fecha = dayDates(el)[0];
	expect(fecha).toContain("12");
	expect(fecha).toContain("Jun");
	expect(cards(el)).toHaveLength(2);
	el.remove();
});

test("cada día tiene su propia fecha fija, una por día", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: june(
				event("Doce", new Date(2026, 5, 12)),
				event("Trece", new Date(2026, 5, 13)),
			),
		});
	});

	const fechas = dayDates(el);
	expect(fechas).toHaveLength(2);
	expect(
		fechas.some((fecha) => fecha.includes("12") && fecha.includes("Jun")),
	).toBe(true);
	expect(
		fechas.some((fecha) => fecha.includes("13") && fecha.includes("Jun")),
	).toBe(true);
	expect(cards(el)).toHaveLength(2);
	el.remove();
});

test("la columna de fecha se queda fija al desplazarse los eventos del día", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: june(event("Uno", new Date(2026, 5, 12))),
		});
	});

	const fecha = el.shadowRoot?.querySelector(".day-date");
	expect(fecha).not.toBeNull();
	expect(getComputedStyle(fecha as Element).position).toBe("sticky");
	el.remove();
});

test("un evento sin fecha no tiene columna de fecha", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({ undated: [event("Sin fecha")] });
	});

	expect(dayDates(el)).toHaveLength(0);
	expect(cards(el)).toHaveLength(1);
	el.remove();
});

// ── HU-806: se mantienen los grupos con su ayuda (#801) ──────────────────

test("mantiene los grupos con su ayuda visible", async () => {
	const el = await mount((groupsEl) => {
		groupsEl.sections = groups({
			byMonth: june(event("Uno", new Date(2026, 5, 12))),
		});
	});

	const root = el.shadowRoot as ShadowRoot;
	const heading = root.querySelector("h2");
	expect(heading?.textContent?.trim()).toBe("June 2026");

	const helpId = heading?.getAttribute("aria-describedby") ?? "";
	const help = root.getElementById(helpId);
	expect(help).not.toBeNull();
	expect((help as HTMLElement).checkVisibility()).toBe(true);
	el.remove();
});
