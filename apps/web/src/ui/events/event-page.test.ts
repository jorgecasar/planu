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
	tags: [],
	createdAt: null,
	...overrides,
});

const offline: Connectivity = {
	online: () => false,
	subscribe: () => () => {},
};

let mounted: PlanuEventPage | undefined;
afterEach(() => {
	mounted?.remove();
	mounted = undefined;
});

/** The session and repository come from contexts; set by hand, as the card's tests do. */
async function mount(
	stored: StoredEvent,
	uid = "u1",
	connectivity?: Connectivity,
): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page");
	el.event = stored;
	if (connectivity) el.connectivity = connectivity;
	(el as unknown as { user: unknown }).user = { uid };
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	return el;
}

const $ = (el: PlanuEventPage, selector: string) =>
	el.shadowRoot?.querySelector<HTMLElement>(selector) ?? null;

const actions = (el: PlanuEventPage) =>
	[...(el.shadowRoot?.querySelectorAll("[data-action]") ?? [])].map((b) =>
		b.getAttribute("data-action"),
	);

test("enseña el título como encabezado, con el foco, y cuándo y dónde", async () => {
	const el = await mount(
		event({
			startDate: new Date(2026, 5, 12),
			endDate: new Date(2026, 5, 12),
			location: "Teatro Real",
		}),
	);
	const heading = $(el, "h2");
	expect(heading?.textContent?.trim()).toBe("Concierto de verano");
	expect(el.shadowRoot?.activeElement).toBe(heading);
	const meta = $(el, ".meta")?.textContent ?? "";
	expect(meta).toContain("Teatro Real");
	expect(meta).toMatch(/12/);
});

test("la portada se ve entera, sin recortar", async () => {
	const el = await mount(
		event({ imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }),
	);
	const img = $(el, "img");
	expect(img).not.toBeNull();
	expect(getComputedStyle(img as HTMLElement).objectFit).not.toBe("cover");
});

test("si la portada falla y luego llega otra imagen, la nueva se intenta", async () => {
	const el = await mount(event({ imageUrl: "https://invalid.example/a.png" }));
	$(el, "img")?.dispatchEvent(new Event("error"));
	await el.updateComplete;
	expect($(el, "img")).toBeNull();

	el.event = event({
		imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
	});
	await el.updateComplete;

	expect($(el, "img")).not.toBeNull();
});

test("la descripción entera, con sus enlaces, y el enlace de más información", async () => {
	const el = await mount(
		event({
			description: "Entradas en https://example.com/entradas <b>ya</b>.",
			infoUrl: "https://example.com/info",
		}),
	);
	const link = $(el, ".description a");
	expect(link?.getAttribute("href")).toBe("https://example.com/entradas");
	expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
	expect(link?.getAttribute("target")).toBe("_blank");
	// What someone wrote is text, never markup.
	expect($(el, ".description b")).toBeNull();
	expect($(el, ".description")?.textContent).toContain("<b>ya</b>");
	const info = $(el, "[data-info-url]");
	expect(info?.getAttribute("href")).toBe("https://example.com/info");
	expect(info?.getAttribute("rel")).toBe("noopener noreferrer");
	expect(info?.getAttribute("target")).toBe("_blank");
});

test("las etiquetas del evento se ven en su página", async () => {
	const el = await mount(event({ tags: ["música", "verano"] }));
	const list = $(el, "ul.tags");
	expect(list?.getAttribute("aria-label")).toBe("Tags");
	expect(
		[...(list?.querySelectorAll("li") ?? [])].map((li) =>
			li.textContent?.trim(),
		),
	).toEqual(["música", "verano"]);
	const plain = await mount(event());
	expect($(plain, "ul.tags")).toBeNull();
});

/** A plan: a day and a time, which is what goes to a calendar. */
const planned = () =>
	event({ startDate: new Date(2026, 5, 12, 21, 30), allDay: false });

test("«Añadir al calendario» baja el .ics de ese evento", async () => {
	const el = await mount(planned());
	const downloads: string[] = [];
	const onClick = (e: Event) => {
		const a = e.target as HTMLAnchorElement;
		if (!a.download) return;
		e.preventDefault();
		downloads.push(a.download);
	};
	document.addEventListener("click", onClick, true);
	$(el, '[data-action="ics"]')?.click();
	document.removeEventListener("click", onClick, true);
	expect(downloads).toEqual(["concierto-de-verano.ics"]);
});

test("«Google Calendar» abre la plantilla en otra pestaña sin opener", async () => {
	const el = await mount(planned());
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	$(el, '[data-action="google"]')?.click();
	const [url, target, features] = open.mock.calls[0] ?? [];
	open.mockRestore();
	expect(String(url)).toContain("calendar.google.com");
	expect(String(url)).toContain("Concierto");
	expect([target, features]).toEqual(["_blank", "noopener"]);
});

test("cancelar el borrado no escribe nada", async () => {
	const el = await mount(event());
	const calls = withRepository(el);
	$(el, '[data-action="delete"]')?.click();
	await el.updateComplete;
	dialogOf(el, "Delete event")
		?.querySelector<HTMLElement>('wa-button[appearance="outlined"]')
		?.click();
	await vi.waitFor(() =>
		expect(dialogOf(el, "Delete event")?.open).toBe(false),
	);
	expect(calls).toEqual([]);
});

test("el dueño puede editar, compartir y borrar", async () => {
	const el = await mount(event());
	expect(actions(el)).toEqual(["edit", "share", "delete"]);
	expect($(el, "wa-badge")).toBeNull();
});

test("sólo un plan, con día y hora, se añade al calendario", async () => {
	const el = await mount(
		event({ startDate: new Date(2026, 5, 12, 20), allDay: false }),
	);
	expect(actions(el)).toEqual(["edit", "share", "ics", "google", "delete"]);
});

test("un invitado editor puede editar y salir, y lo dice la etiqueta", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(actions(el)).toEqual(["edit", "leave"]);
	expect($(el, "wa-badge")?.textContent?.trim()).toBe("Shared: you can edit");
});

test("un invitado lector sólo puede salir", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(actions(el)).toEqual(["leave"]);
	expect($(el, "planu-event-editor")).toBeNull();
	expect($(el, "wa-badge")?.textContent?.trim()).toBe("Shared: view only");
});

test("sin conexión, lo que la necesita se desactiva y se avisa", async () => {
	const el = await mount(
		event({ startDate: new Date(2026, 5, 12, 20), allDay: false }),
		"u1",
		offline,
	);
	const disabled = (action: string) =>
		(
			el.shadowRoot?.querySelector(`[data-action="${action}"]`) as
				| (HTMLElement & { disabled: boolean })
				| null
		)?.disabled;
	expect(disabled("edit")).toBe(false);
	expect(disabled("ics")).toBe(false);
	expect(disabled("share")).toBe(true);
	expect(disabled("google")).toBe(true);
	expect(disabled("delete")).toBe(true);
	expect($(el, "[data-offline]")).not.toBeNull();
});

test("«Editar» abre el editor de siempre con este evento, y cerrarlo se queda aquí", async () => {
	const el = await mount(event());
	const editor = () =>
		el.shadowRoot?.querySelector("planu-event-editor") as
			| (HTMLElement & { open: boolean; event?: { id: string } })
			| null;
	expect(editor()?.open).toBe(false);
	$(el, '[data-action="edit"]')?.click();
	await el.updateComplete;
	expect(editor()?.open).toBe(true);
	expect(editor()?.event?.id).toBe("e1");
	editor()?.dispatchEvent(new CustomEvent("planu-editor-close"));
	await el.updateComplete;
	expect(editor()?.open).toBe(false);
});

test("«Compartir» abre el diálogo de compartir", async () => {
	const el = await mount(event());
	$(el, '[data-action="share"]')?.click();
	await el.updateComplete;
	const dialog = el.shadowRoot?.querySelector("planu-share-dialog") as
		| (HTMLElement & { open: boolean })
		| null;
	expect(dialog?.open).toBe(true);
});

/** A repository that records the calls and fails on demand. */
function withRepository(el: PlanuEventPage, failWith?: Error) {
	const calls: unknown[][] = [];
	const write =
		(kind: string) =>
		async (...args: unknown[]) => {
			calls.push([kind, ...args]);
			if (failWith) throw failWith;
		};
	(el as unknown as { eventRepository: unknown }).eventRepository = {
		leave: write("leave"),
		delete: write("delete"),
	};
	return calls;
}

const dialogOf = (el: PlanuEventPage, label: string) =>
	el.shadowRoot?.querySelector<HTMLElement & { open: boolean }>(
		`wa-dialog[label="${label}"]`,
	);

async function confirm(el: PlanuEventPage, action: string, label: string) {
	$(el, `[data-action="${action}"]`)?.click();
	await el.updateComplete;
	expect(dialogOf(el, label)?.open).toBe(true);
	const button = dialogOf(el, label)?.querySelector<HTMLElement>(
		'wa-button[variant="danger"]',
	);
	button?.click();
}

test("borrar pide confirmación, escribe y vuelve a la lista", async () => {
	const el = await mount(event());
	const calls = withRepository(el);
	const seen: unknown[] = [];
	el.addEventListener("planu-event-removing", (e) =>
		seen.push((e as CustomEvent).detail),
	);
	el.addEventListener("planu-navigate", (e) =>
		seen.push((e as CustomEvent).detail),
	);
	await confirm(el, "delete", "Delete event");
	await vi.waitFor(() =>
		expect(seen).toEqual([{ id: "e1" }, { path: "/app", replace: true }]),
	);
	expect(calls).toEqual([["delete", "e1", "u1"]]);
});

test("si borrar falla, el diálogo sigue abierto con el motivo", async () => {
	const el = await mount(event());
	withRepository(el, new Error("denied"));
	await confirm(el, "delete", "Delete event");
	await vi.waitFor(() =>
		expect(
			dialogOf(el, "Delete event")
				?.querySelector("wa-callout")
				?.textContent?.trim(),
		).toBe("The event could not be deleted. Please try again."),
	);
	expect(dialogOf(el, "Delete event")?.open).toBe(true);
});

test("si salir falla, el diálogo sigue abierto con el motivo", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	withRepository(el, new Error("denied"));
	await confirm(el, "leave", "Leave event");
	await vi.waitFor(() =>
		expect(
			dialogOf(el, "Leave event")
				?.querySelector("wa-callout")
				?.textContent?.trim(),
		).toBe("You could not be removed from this event."),
	);
});

test("salir de un evento compartido escribe la salida de quien mira", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	const calls = withRepository(el);
	await confirm(el, "leave", "Leave event");
	await vi.waitFor(() => expect(calls).toEqual([["leave", "e1", "u2"]]));
});
