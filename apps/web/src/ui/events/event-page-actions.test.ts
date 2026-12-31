import { afterEach, expect, test, vi } from "vitest";
import type { Connectivity } from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const planned = (overrides: Partial<StoredEvent> = {}): StoredEvent =>
	event({
		startDate: new Date(2026, 5, 12, 20, 0),
		allDay: false,
		...overrides,
	});

const offline: Connectivity = {
	online: () => false,
	subscribe: () => () => {},
};

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

async function mount(
	stored: StoredEvent,
	uid: string | null = "u1",
	connectivity?: Connectivity,
): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	if (connectivity) el.connectivity = connectivity;
	(el as unknown as { user: unknown }).user = uid ? { uid } : null;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const $ = (el: PlanuEventPage, selector: string) =>
	el.shadowRoot?.querySelector<HTMLElement>(selector) ?? null;

const isBefore = (a: Element | null, b: Element | null): boolean =>
	Boolean(
		a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
	);

/** Actions shown directly on the page, outside the overflow menu. */
const rowActions = (el: PlanuEventPage): string[] =>
	[...(el.shadowRoot?.querySelectorAll("[data-action]") ?? [])]
		.filter((node) => !node.closest("wa-dropdown"))
		.map((node) => node.getAttribute("data-action") ?? "");

/** Actions tucked inside the overflow menu. */
const menuActions = (el: PlanuEventPage): string[] =>
	[...(el.shadowRoot?.querySelectorAll("wa-dropdown [data-action]") ?? [])].map(
		(node) => node.getAttribute("data-action") ?? "",
	);

const isDisabled = (el: PlanuEventPage, action: string): boolean =>
	Boolean(
		(
			el.shadowRoot?.querySelector(`[data-action="${action}"]`) as
				| (HTMLElement & { disabled?: boolean })
				| null
		)?.disabled,
	);

/** Opens the more menu and activates one of its items as a user would. */
async function chooseMenuAction(
	el: PlanuEventPage,
	action: string,
): Promise<void> {
	$(el, 'wa-dropdown [slot="trigger"]')?.click();
	await el.updateComplete;
	$(el, `wa-dropdown [data-action="${action}"]`)?.click();
	await el.updateComplete;
}

test("de arriba abajo: barra («‹ Planes», «⋯»), título, fecha y lugar, fila de acciones, descripción y etiquetas, aviso", async () => {
	const el = await mount(
		planned({
			location: "Teatro Real",
			description: "Puertas a las 19:30",
			tags: ["música"],
		}),
	);

	const back = $(el, 'a[href="/app"]');
	const menu = $(el, "wa-dropdown");
	const trigger = $(el, 'wa-dropdown [slot="trigger"]');
	const title = $(el, "h2");
	const meta = $(el, ".meta");
	const edit = $(el, '[data-action="edit"]');
	const share = $(el, '[data-action="share"]');
	const google = $(el, '[data-action="google"]');
	const description = $(el, ".description");
	const tags = $(el, "ul.tags");
	const reminder = $(el, "planu-event-reminder");

	expect(back).not.toBeNull();
	expect(back?.textContent).toMatch(/plans/i);
	expect(menu).not.toBeNull();
	expect(trigger).not.toBeNull();

	expect(isBefore(back, title)).toBe(true);
	expect(isBefore(menu, title)).toBe(true);
	expect(isBefore(title, meta)).toBe(true);
	expect(isBefore(meta, edit)).toBe(true);
	expect(isBefore(meta, share)).toBe(true);
	expect(isBefore(meta, google)).toBe(true);
	expect(isBefore(edit, description)).toBe(true);
	expect(isBefore(google, description)).toBe(true);
	expect(isBefore(description, tags)).toBe(true);
	expect(isBefore(tags, reminder)).toBe(true);

	const backRect = back?.getBoundingClientRect();
	const triggerRect = trigger?.getBoundingClientRect();
	const titleRect = title?.getBoundingClientRect();
	expect(backRect && triggerRect && titleRect).toBeTruthy();
	if (backRect && triggerRect && titleRect) {
		// Back link and more menu share the top bar above the title.
		expect(backRect.top).toBeLessThan(triggerRect.bottom);
		expect(triggerRect.top).toBeLessThan(backRect.bottom);
		expect(backRect.bottom).toBeLessThanOrEqual(titleRect.top + 1);
		expect(triggerRect.bottom).toBeLessThanOrEqual(titleRect.top + 1);
	}

	const seen: Array<{ path?: string }> = [];
	el.addEventListener("planu-navigate", (e) =>
		seen.push((e as CustomEvent<{ path?: string }>).detail),
	);
	const click = new MouseEvent("click", { cancelable: true, bubbles: true });
	back?.dispatchEvent(click);
	expect(click.defaultPrevented).toBe(true);
	expect(seen[0]?.path).toBe("/app");
});

test("la fila muestra Editar, Compartir y un único botón de calendario que abre Google Calendar", async () => {
	const ownerPlanned = await mount(planned(), "u1");
	expect(rowActions(ownerPlanned)).toEqual(["edit", "share", "google"]);

	const open = vi.spyOn(window, "open").mockReturnValue(null);
	$(ownerPlanned, '[data-action="google"]')?.click();
	const [url, target, features] = open.mock.calls[0] ?? [];
	expect(String(url)).toContain("calendar.google.com");
	expect([target, features]).toEqual(["_blank", "noopener"]);

	const ownerUnplanned = await mount(event(), "u1");
	expect(rowActions(ownerUnplanned)).toEqual(["edit", "share"]);

	const editorPlanned = await mount(
		planned({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(rowActions(editorPlanned)).toEqual(["edit", "google"]);

	const editorUnplanned = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(rowActions(editorUnplanned)).toEqual(["edit"]);

	const viewerPlanned = await mount(
		planned({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(rowActions(viewerPlanned)).toEqual(["google"]);

	const viewerUnplanned = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(rowActions(viewerUnplanned)).toEqual([]);
});

test("Repetir, Borrar, Salir y Descargar .ics van dentro de «⋯» con los mismos permisos", async () => {
	const ownerPlanned = await mount(planned(), "u1");
	expect(menuActions(ownerPlanned).sort()).toEqual(["delete", "ics", "repeat"]);

	const ownerUnplanned = await mount(event(), "u1");
	expect(menuActions(ownerUnplanned).sort()).toEqual(["delete", "repeat"]);

	const editorPlanned = await mount(
		planned({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(menuActions(editorPlanned).sort()).toEqual(["ics", "leave", "repeat"]);

	const editorUnplanned = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(menuActions(editorUnplanned).sort()).toEqual(["leave", "repeat"]);

	const viewerPlanned = await mount(
		planned({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(menuActions(viewerPlanned).sort()).toEqual(["ics", "leave", "repeat"]);

	const viewerUnplanned = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(menuActions(viewerUnplanned).sort()).toEqual(["leave", "repeat"]);
});

test("las acciones dentro de «⋯» descargan el .ics, borran y abren el diálogo de salir", async () => {
	const owner = await mount(planned(), "u1");
	const downloads: string[] = [];
	const onDownload = (e: Event) => {
		const a = e.target as HTMLAnchorElement;
		if (!a.download) return;
		e.preventDefault();
		downloads.push(a.download);
	};
	document.addEventListener("click", onDownload, true);
	await chooseMenuAction(owner, "ics");
	document.removeEventListener("click", onDownload, true);
	expect(downloads).toEqual(["concierto-de-verano.ics"]);

	const deleted: unknown[] = [];
	owner.addEventListener("planu-delete-event", (e) =>
		deleted.push((e as CustomEvent).detail),
	);
	await chooseMenuAction(owner, "delete");
	expect(deleted).toEqual([{ id: "e1", ownerUid: "u1" }]);

	const viewer = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	await chooseMenuAction(viewer, "leave");
	const dialog = $(viewer, 'wa-dialog[label="Leave plan"]') as
		| (HTMLElement & { open?: boolean })
		| null;
	expect(dialog?.open).toBe(true);
});

test("sin nada que mostrar en el menú, «⋯» no aparece", async () => {
	const empty = await mount(event(), null);
	expect($(empty, "wa-dropdown")).toBeNull();
	expect($(empty, 'a[href="/app"]')).not.toBeNull();

	const withIcsOnly = await mount(planned(), null);
	expect($(withIcsOnly, "wa-dropdown")).not.toBeNull();
	expect(menuActions(withIcsOnly)).toEqual(["ics"]);
});

test("sin conexión se desactivan las mismas acciones en la fila y en «⋯»", async () => {
	const owner = await mount(planned(), "u1", offline);
	expect(isDisabled(owner, "edit")).toBe(false);
	expect(isDisabled(owner, "share")).toBe(true);
	expect(isDisabled(owner, "google")).toBe(true);
	expect(isDisabled(owner, "ics")).toBe(false);
	expect(isDisabled(owner, "delete")).toBe(true);
	expect($(owner, "[data-offline]")).not.toBeNull();

	const viewer = await mount(
		planned({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
		offline,
	);
	expect(isDisabled(viewer, "google")).toBe(true);
	expect(isDisabled(viewer, "ics")).toBe(false);
	expect(isDisabled(viewer, "leave")).toBe(true);
	expect($(viewer, "[data-offline]")).not.toBeNull();
});
