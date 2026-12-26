import { expect, test } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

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

/**
 * The card reads the session from a context; with no provider in the test,
 * the field is set by hand, the same trick `event-editor.test.ts` uses for
 * its repository.
 */
async function mount(
	stored: StoredEvent,
	uid: string | null = "u1",
	el = document.createElement("planu-event-card") as PlanuEventCard,
): Promise<PlanuEventCard> {
	el.event = stored;
	(el as unknown as { user: unknown }).user = uid ? { uid } : null;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const dateBlock = (el: PlanuEventCard): string =>
	el.shadowRoot
		?.querySelector(".date-block")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

// ── Date block (GH-188) ──────────────────────────────────────────────────────

test("la tarjeta empieza por el día y el mes", async () => {
	const el = await mount(event({ startDate: new Date(2026, 5, 12) }));

	expect(dateBlock(el)).toBe("12 Jun");
	// Before the title in the DOM, not just painted on its left.
	const block = el.shadowRoot?.querySelector(".date-block");
	expect(block?.nextElementSibling?.querySelector("h3")).toBeTruthy();
	el.remove();
});

test("sin fecha, el bloque lo dice en vez de quedarse vacío", async () => {
	const el = await mount(event());
	expect(dateBlock(el)).toBe("No date");
	el.remove();
});

test("la descripción se corta a dos líneas", async () => {
	// Measured against a one-line description in the same card, not against
	// `line-height`: the test page loads no theme, so the token behind it
	// resolves to `normal`, which has no number to compare with.
	const height = async (description: string) => {
		const el = await mount(event({ description }));
		el.style.inlineSize = "20rem";
		await el.updateComplete;
		const box = el.shadowRoot
			?.querySelector(".description")
			?.getBoundingClientRect();
		el.remove();
		return box?.height ?? 0;
	};

	const line = await height("Corta.");
	const long = await height("Una descripción larga. ".repeat(40));
	expect(line).toBeGreaterThan(0);
	expect(long).toBeGreaterThan(line);
	expect(long).toBeLessThanOrEqual(2 * line + 1);
});

// ── Clickable card (GH-188) ──────────────────────────────────────────────────

/** What a pointer at the centre of `target` would hit inside the card. */
function hitAt(el: PlanuEventCard, target: Element | null | undefined) {
	const box = target?.getBoundingClientRect();
	if (!box) return null;
	return (
		el.shadowRoot?.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		) ?? null
	);
}

test("pulsar en cualquier parte de la tarjeta abre la página del evento", async () => {
	const el = await mount(event({ description: "Al aire libre." }));
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);

	// The description is not a control: what lies under it is the title's
	// stretched layer, so the click lands on the one link.
	const hit = hitAt(el, el.shadowRoot?.querySelector(".description"));
	expect(hit?.matches("a.open")).toBe(true);
	(hit as HTMLElement).click();

	expect(navigations).toEqual([{ path: "/app/events/e1" }]);
	el.remove();
});

test("el título es un enlace a la página: con Ctrl se abre en otra pestaña", async () => {
	const el = await mount(event());
	const link = el.shadowRoot?.querySelector<HTMLAnchorElement>("a.open");
	expect(link?.getAttribute("href")).toBe("/app/events/e1");
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) => navigations.push(e));
	const click = new MouseEvent("click", {
		ctrlKey: true,
		bubbles: true,
		cancelable: true,
	});
	link?.addEventListener("click", (e) => e.preventDefault(), { once: true });
	link?.dispatchEvent(click);
	expect(navigations).toEqual([]);
	el.remove();
});

test("al volver de su página, el foco vuelve al enlace de esa tarjeta", async () => {
	const first = await mount(event());
	first.shadowRoot?.querySelector<HTMLElement>("a.open")?.click();
	first.remove();

	const back = await mount(event());
	await new Promise((resolve) => requestAnimationFrame(resolve));
	expect(back.shadowRoot?.activeElement?.matches("a.open")).toBe(true);
	back.remove();
});

test("los controles del pie siguen recibiendo su clic", async () => {
	const el = await mount(event({ infoUrl: "https://feria.example/info" }));
	const info = el.shadowRoot?.querySelector("[data-info-url]");
	expect(info).not.toBeNull();
	expect(hitAt(el, info)?.closest("wa-button")).toBe(info);
	const more = el.shadowRoot?.querySelector('wa-dropdown [slot="trigger"]');
	expect(more).not.toBeNull();
	expect(hitAt(el, more)?.closest("wa-button")).toBe(more);
	el.remove();
});

test("«Editar» vive en el menú de la tarjeta, no como botón propio", async () => {
	const el = await mount(event());
	const ownEdit = [
		...(el.shadowRoot?.querySelectorAll("wa-button") ?? []),
	].find((button) => button.textContent?.includes("Edit"));
	expect(ownEdit).toBeUndefined();
	const menuEdit = el.shadowRoot?.querySelector(
		'wa-dropdown-item[value="edit"]',
	);
	expect(menuEdit?.textContent?.trim()).toBe("Edit");
	el.remove();
});

test("quien sólo puede leer también abre la página del evento", async () => {
	const el = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(el.shadowRoot?.querySelector("a.open")?.textContent?.trim()).toBe(
		"Concierto de verano",
	);
	el.remove();
});

// ── «⋯» menu (GH-188) ────────────────────────────────────────────────────────

const menuItems = (el: PlanuEventCard) =>
	[
		...(el.shadowRoot?.querySelectorAll("wa-dropdown > wa-dropdown-item") ??
			[]),
	].map((item) => item.getAttribute("value"));

test("el menú «⋯» se llama como su evento", async () => {
	const el = await mount(event());
	const trigger = el.shadowRoot?.querySelector('wa-dropdown [slot="trigger"]');
	expect(trigger?.textContent?.replace(/\s+/g, " ").trim()).toBe(
		"More actions for “Concierto de verano”",
	);
	// At the footer's end edge, apart from «Edit».
	const right = (node?: Element | null) => node?.getBoundingClientRect().right;
	expect(right(el.shadowRoot?.querySelector(".actions"))).toBe(right(trigger));
	// The name is clipped by the shared utility, not painted.
	const hidden = trigger?.querySelector(".wa-visually-hidden") as Element;
	expect(getComputedStyle(hidden).width).toBe("1px");
	expect(getComputedStyle(hidden).clipPath).not.toBe("none");
	el.remove();
});

/** A plan: a concrete day at a concrete time (GH-770). */
const planned = (overrides: Partial<StoredEvent> = {}) =>
	event({
		startDate: new Date(2026, 5, 12, 21, 30),
		allDay: false,
		...overrides,
	});

test("sólo un plan con día y hora ofrece añadirlo al calendario", async () => {
	const undated = await mount(event());
	expect(menuItems(undated)).not.toContain("ics");
	expect(menuItems(undated)).not.toContain("google");
	expect(menuItems(undated)).toEqual(
		expect.arrayContaining(["edit", "remind", "share", "delete"]),
	);
	expect(menuItems(undated)).toHaveLength(4);
	undated.remove();

	// A day with no time has no hour to write (ADR 0032).
	const allDay = await mount(event({ startDate: new Date(2026, 5, 12) }));
	expect(menuItems(allDay)).not.toContain("ics");
	expect(menuItems(allDay)).not.toContain("google");
	expect(menuItems(allDay)).toEqual(
		expect.arrayContaining(["edit", "remind", "share", "delete"]),
	);
	expect(menuItems(allDay)).toHaveLength(4);
	allDay.remove();

	const plan = await mount(planned());
	const all = ["edit", "ics", "google", "remind", "share", "delete"];
	expect(menuItems(plan)).toEqual(expect.arrayContaining(all));
	expect(menuItems(plan)).toHaveLength(6);
	plan.remove();
});

test("añadir al calendario está a un toque, no en un submenú", async () => {
	const el = await mount(planned());
	const item = el.shadowRoot?.querySelector('wa-dropdown-item[value="ics"]');
	expect(item?.parentElement?.tagName).toBe("WA-DROPDOWN");
	expect(item?.hasAttribute("slot")).toBe(false);
	expect(item?.textContent).toMatch(/Add to calendar/);
	expect(el.shadowRoot?.querySelector('[slot="submenu"]')).toBeNull();
	el.remove();
});

/** Picks a menu item the way `wa-dropdown` reports it. */
async function pick(el: PlanuEventCard, value: string): Promise<void> {
	const item = el.shadowRoot?.querySelector(
		`wa-dropdown-item[value="${value}"]`,
	);
	el.shadowRoot
		?.querySelector("wa-dropdown")
		?.dispatchEvent(
			new CustomEvent("wa-select", { detail: { item }, bubbles: true }),
		);
	await el.updateComplete;
}

test("«Descargar .ics» baja el fichero de ese evento", async () => {
	const el = await mount(planned());
	const downloads: string[] = [];
	const onClick = (e: Event) => {
		const a = e.target as HTMLAnchorElement;
		if (!a.download) return;
		e.preventDefault();
		downloads.push(a.download);
	};
	document.addEventListener("click", onClick, true);
	await pick(el, "ics");
	document.removeEventListener("click", onClick, true);

	expect(downloads).toHaveLength(1);
	expect(downloads[0]).toMatch(/\.ics$/);
	el.remove();
});

test("«Google Calendar» abre la plantilla en otra pestaña sin opener", async () => {
	const el = await mount(planned());
	const calls: unknown[][] = [];
	const original = window.open;
	window.open = ((...args: unknown[]) => {
		calls.push(args);
		return null;
	}) as typeof window.open;
	await pick(el, "google");
	window.open = original;

	expect(calls).toHaveLength(1);
	const [url, target, features] = calls[0] as string[];
	expect(url).toContain("calendar.google.com");
	expect(url).toContain("Concierto");
	expect(target).toBe("_blank");
	expect(features).toBe("noopener");
	el.remove();
});

test("un invitado lector puede avisarse y salir, y un editor además editar", async () => {
	const viewer = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(menuItems(viewer).sort()).toEqual(["leave", "remind"]);
	viewer.remove();

	const editor = await mount(
		event({ memberIds: ["u1", "u2"], roles: { u2: "editor" } }),
		"u2",
	);
	expect(menuItems(editor).sort()).toEqual(["edit", "leave", "remind"]);
	editor.remove();
});

test("elegir «Borrar» en el menú pide confirmación", async () => {
	const el = await mount(event());
	const dropdown = el.shadowRoot?.querySelector("wa-dropdown");
	const item = el.shadowRoot?.querySelector('wa-dropdown-item[value="delete"]');
	dropdown?.dispatchEvent(
		new CustomEvent("wa-select", { detail: { item }, bubbles: true }),
	);
	await el.updateComplete;

	const dialog = el.shadowRoot?.querySelector<HTMLElement & { open: boolean }>(
		'wa-dialog[label="Delete event"]',
	);
	expect(dialog?.open).toBe(true);
	el.remove();
});

// ── Leaving and deleting: the write and what the card says about it ─────────

interface Calls {
	leave: unknown[][];
	delete: unknown[][];
}

/** A repository that records the calls and fails on demand. */
function withRepository(
	el: PlanuEventCard,
	failWith?: Error,
): { calls: Calls } {
	const calls: Calls = { leave: [], delete: [] };
	const write =
		(kind: keyof Calls) =>
		async (...args: unknown[]) => {
			calls[kind].push(args);
			if (failWith) throw failWith;
		};
	(el as unknown as { eventRepository: unknown }).eventRepository = {
		leave: write("leave"),
		delete: write("delete"),
	};
	return { calls };
}

const dialogOf = (el: PlanuEventCard, label: string) =>
	el.shadowRoot?.querySelector<HTMLElement & { open: boolean }>(
		`wa-dialog[label="${label}"]`,
	);

/** Resolves when the dialog reports it finished the given transition. */
const after = (dialog: Element | null | undefined, event: string) =>
	new Promise<void>((resolve) =>
		dialog?.addEventListener(event, () => resolve(), { once: true }),
	);

/** Opens a dialog from the menu and waits until it is fully open. */
async function openDialog(
	el: PlanuEventCard,
	item: string,
	label: string,
): Promise<void> {
	const shown = after(dialogOf(el, label), "wa-after-show");
	await pick(el, item);
	await shown;
}

/**
 * Presses the footer button of a dialog by its text. `closes` is whether the
 * press should end with the dialog shut: its `open` only goes false once the
 * hide animation ends, so that case waits for `wa-after-hide`, and the others
 * wait for nothing.
 */
async function press(
	el: PlanuEventCard,
	label: string,
	text: string,
	closes: boolean,
): Promise<void> {
	const dialog = dialogOf(el, label);
	const hidden = closes ? after(dialog, "wa-after-hide") : Promise.resolve();
	const button = [...(dialog?.querySelectorAll("wa-button") ?? [])].find(
		(b) => b.textContent?.trim() === text,
	);
	button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await hidden;
	// The write settles, then the state it set renders.
	await new Promise((resolve) => setTimeout(resolve));
	await el.updateComplete;
}

const guest = () => event({ memberIds: ["u1", "u2"], roles: { u2: "editor" } });

test("salir de un evento ajeno quita al invitado y cierra el diálogo", async () => {
	const el = await mount(guest(), "u2");
	const { calls } = withRepository(el);

	await openDialog(el, "leave", "Leave event");
	expect(dialogOf(el, "Leave event")?.open).toBe(true);
	await press(el, "Leave event", "Leave", true);

	expect(calls.leave).toEqual([["e1", "u2"]]);
	expect(dialogOf(el, "Leave event")?.open).toBe(false);
	expect(el.shadowRoot?.querySelector("wa-callout")).toBeNull();
	el.remove();
});

test("cancelar la salida no escribe nada", async () => {
	const el = await mount(guest(), "u2");
	const { calls } = withRepository(el);

	await openDialog(el, "leave", "Leave event");
	await press(el, "Leave event", "Cancel", true);

	expect(calls.leave).toEqual([]);
	expect(dialogOf(el, "Leave event")?.open).toBe(false);
	el.remove();
});

test("si salir falla, la tarjeta lo dice y cierra el diálogo", async () => {
	const el = await mount(guest(), "u2");
	withRepository(el, new Error("denied"));

	await openDialog(el, "leave", "Leave event");
	await press(el, "Leave event", "Leave", true);

	expect(el.shadowRoot?.querySelector("wa-callout")?.textContent?.trim()).toBe(
		"You could not be removed from this event.",
	);
	expect(dialogOf(el, "Leave event")?.open).toBe(false);
	el.remove();
});

test("confirmar el borrado lo escribe una vez y cierra el diálogo", async () => {
	const el = await mount(event());
	const { calls } = withRepository(el);

	await openDialog(el, "delete", "Delete event");
	await press(el, "Delete event", "Delete", true);

	expect(calls.delete).toEqual([["e1", "u1"]]);
	expect(dialogOf(el, "Delete event")?.open).toBe(false);
	el.remove();
});

test("cancelar el borrado no escribe nada", async () => {
	const el = await mount(event());
	const { calls } = withRepository(el);

	await openDialog(el, "delete", "Delete event");
	await press(el, "Delete event", "Cancel", true);

	expect(calls.delete).toEqual([]);
	expect(dialogOf(el, "Delete event")?.open).toBe(false);
	el.remove();
});

test("si borrar falla, el diálogo sigue abierto con el motivo", async () => {
	const el = await mount(event());
	withRepository(el, new Error("denied"));

	await openDialog(el, "delete", "Delete event");
	await press(el, "Delete event", "Delete", false);

	expect(dialogOf(el, "Delete event")?.open).toBe(true);
	expect(
		dialogOf(el, "Delete event")
			?.querySelector("wa-callout")
			?.textContent?.trim(),
	).toBe("The event could not be deleted. Please try again.");
	el.remove();
});

// ── Announcing a removal so the list can keep the keyboard focus (HU-698) ───

/** Records the removal events the card sends up. */
function listenRemovals(el: PlanuEventCard): string[] {
	const seen: string[] = [];
	el.addEventListener("planu-event-removing", (e) =>
		seen.push(`removing:${(e as CustomEvent<{ id: string }>).detail.id}`),
	);
	return seen;
}

test("borrar avisa antes de escribir", async () => {
	const el = await mount(event());
	withRepository(el);
	const seen = listenRemovals(el);

	await openDialog(el, "delete", "Delete event");
	await press(el, "Delete event", "Delete", true);

	expect(seen).toEqual(["removing:e1"]);
	el.remove();
});

test("si borrar falla, el aviso ya salió y el diálogo sigue abierto", async () => {
	const el = await mount(event());
	withRepository(el, new Error("denied"));
	const seen = listenRemovals(el);

	await openDialog(el, "delete", "Delete event");
	await press(el, "Delete event", "Delete", false);

	expect(seen).toEqual(["removing:e1"]);
	el.remove();
});

test("salir avisa antes de escribir", async () => {
	const el = await mount(guest(), "u2");
	withRepository(el);
	const seen = listenRemovals(el);

	await openDialog(el, "leave", "Leave event");
	await press(el, "Leave event", "Leave", true);

	expect(seen).toEqual(["removing:e1"]);
	el.remove();
});

test("si salir falla, el aviso ya salió y la tarjeta sigue ahí", async () => {
	const el = await mount(guest(), "u2");
	withRepository(el, new Error("denied"));
	const seen = listenRemovals(el);

	await openDialog(el, "leave", "Leave event");
	await press(el, "Leave event", "Leave", true);

	expect(seen).toEqual(["removing:e1"]);
	el.remove();
});

test("focusEntry pone el foco en el primer botón de las acciones", async () => {
	const el = await mount(event());

	el.focusEntry();

	const first = el.shadowRoot?.querySelector(".actions wa-button");
	expect(first).not.toBeNull();
	expect(el.shadowRoot?.activeElement).toBe(first);
	el.remove();
});

// ── Cover thumbnail (HU-640) ─────────────────────────────────────────────────

test("una portada que no carga se cambia por un hueco neutro, sin icono de imagen rota", async () => {
	const url =
		"https://firebasestorage.googleapis.com.invalid/v0/b/b/o/events%2Fu1%2Fa.jpg";
	const el = await mount(event({ imageUrl: url }));
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	img.dispatchEvent(new globalThis.Event("error"));
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("img")).toBeNull();
	const placeholder = el.shadowRoot?.querySelector(
		".cover-placeholder",
	) as HTMLElement;
	expect(placeholder.getAttribute("slot")).toBe("media");
	expect(placeholder.getAttribute("aria-hidden")).toBe("true");
	expect(getComputedStyle(placeholder).aspectRatio).toBe("16 / 9");
	el.remove();
});

test("al cambiar la portada se vuelve a intentar cargarla", async () => {
	const el = await mount(event({ imageUrl: "https://x.invalid/a.jpg" }));
	el.shadowRoot
		?.querySelector("img")
		?.dispatchEvent(new globalThis.Event("error"));
	await el.updateComplete;
	el.event = event({ imageUrl: "https://x.invalid/b.jpg" });
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("img")?.getAttribute("src")).toBe(
		"https://x.invalid/b.jpg",
	);
	el.remove();
});

test("la portada de la tarjeta es una miniatura recortada de caja fija", async () => {
	const el = await mount(
		event({ imageUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }),
	);
	const img = el.shadowRoot?.querySelector("img") as HTMLImageElement;
	const style = getComputedStyle(img);
	expect(style.objectFit).toBe("cover");
	expect(style.aspectRatio).toBe("16 / 9");
	expect(img.loading).toBe("lazy");
	expect(img.decoding).toBe("async");
	// Decorative: the title sits right next to it.
	expect(img.getAttribute("alt")).toBe("");
	el.remove();
});

test("sin red, compartir, salir y borrar se desactivan y el menú lo explica", async () => {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.event = planned();
	Object.assign(el, {
		user: { uid: "u1" },
		connectivity: { online: () => false, subscribe: () => () => {} },
	});
	document.body.append(el);
	await el.updateComplete;

	const item = (value: string) =>
		el.shadowRoot?.querySelector(`wa-dropdown-item[value=${value}]`);
	expect(item("share")?.hasAttribute("disabled")).toBe(true);
	expect(item("delete")?.hasAttribute("disabled")).toBe(true);
	expect(item("google")?.hasAttribute("disabled")).toBe(true);
	expect(item("ics")?.hasAttribute("disabled")).toBe(false);
	expect(el.shadowRoot?.querySelector("[data-offline]")?.textContent).toMatch(
		/connection/i,
	);
	el.remove();
});

// ── Compact card (#777) ──────────────────────────────────────────────────────

test("la tarjeta compacta muestra la portada y las etiquetas y deja la descripción para el detalle", async () => {
	const coverUrl = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
	const container = document.createElement("div");
	container.style.inlineSize = "1280px";
	document.body.append(container);
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	el.event = event({
		description: "Al aire libre",
		imageUrl: coverUrl,
		tags: ["música"],
		startDate: new Date(2026, 5, 12),
	});
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	container.append(el);
	await el.updateComplete;
	try {
		const root = el.shadowRoot;

		expect(el.hasAttribute("compact")).toBe(true);
		const img = root?.querySelector("img");
		expect(img).not.toBeNull();
		expect(img?.getAttribute("src")).toBe(coverUrl);
		expect(img && getComputedStyle(img).display).not.toBe("none");
		expect(root?.querySelector(".description")).toBeNull();
		const tags = [...(root?.querySelectorAll(".tags li") ?? [])].map((li) =>
			li.textContent?.trim(),
		);
		expect(tags).toEqual(["música"]);
		expect(root?.querySelector("h3")?.textContent?.trim()).toBe(
			"Concierto de verano",
		);
		// Only the «⋯» menu trigger stays in the row; «Edit» lives inside it.
		const buttons = [...(root?.querySelectorAll(".actions wa-button") ?? [])];
		expect(
			buttons.map((b) => b.textContent?.replace(/\s+/g, " ").trim()),
		).toEqual(["More actions for “Concierto de verano”"]);
		expect(
			root
				?.querySelector('wa-dropdown-item[value="edit"]')
				?.textContent?.trim(),
		).toBe("Edit");
		// No empty padded extras band left under the card.
		const card = root?.querySelector("wa-card") as HTMLElement & {
			updateComplete: Promise<unknown>;
		};
		await card.updateComplete;
		const extras = root?.querySelector(".extras");
		expect(extras && getComputedStyle(extras).display).toBe("none");
	} finally {
		container.remove();
	}
});

test("en móvil, focusEntry enfoca el disparador del menú en la tarjeta compacta", async () => {
	const { innerWidth, innerHeight } = window;
	await page.viewport(390, 844);
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	const compact = await mount(event(), "u1", el);
	try {
		compact.focusEntry();

		const trigger = compact.shadowRoot?.querySelector(
			'wa-dropdown [slot="trigger"]',
		);
		expect(trigger).not.toBeNull();
		expect(compact.shadowRoot?.activeElement).toBe(trigger);
	} finally {
		compact.remove();
		await page.viewport(innerWidth, innerHeight);
	}
});

test("en móvil sin red, «Editar» sigue habilitado en el menú de la tarjeta compacta", async () => {
	const { innerWidth, innerHeight } = window;
	await page.viewport(390, 844);
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	el.connectivity = { online: () => false, subscribe: () => () => {} };
	const compact = await mount(planned(), "u1", el);
	try {
		const editItem = compact.shadowRoot?.querySelector(
			'wa-dropdown-item[value="edit"]',
		);
		expect(editItem).not.toBeNull();
		expect(editItem?.hasAttribute("disabled")).toBe(false);
		expect(
			compact.shadowRoot
				?.querySelector('wa-dropdown-item[value="share"]')
				?.hasAttribute("disabled"),
		).toBe(true);
		expect(
			compact.shadowRoot
				?.querySelector('wa-dropdown-item[value="delete"]')
				?.hasAttribute("disabled"),
		).toBe(true);
	} finally {
		compact.remove();
		await page.viewport(innerWidth, innerHeight);
	}
});

test("la tarjeta compacta mantiene «Editar» en el menú al cambiar el ancho", async () => {
	const { innerWidth, innerHeight } = window;
	const resize = async (
		card: PlanuEventCard,
		width: number,
		height: number,
	) => {
		await page.viewport(width, height);
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await card.updateComplete;
	};
	const ownEdit = (card: PlanuEventCard) =>
		[...(card.shadowRoot?.querySelectorAll(".actions wa-button") ?? [])].find(
			(button) => button.textContent?.includes("Edit"),
		);
	const menuEdit = (card: PlanuEventCard) =>
		card.shadowRoot?.querySelector('wa-dropdown-item[value="edit"]');

	await page.viewport(390, 844);
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	const compact = await mount(event(), "u1", el);
	try {
		expect(ownEdit(compact)).toBeUndefined();
		expect(menuEdit(compact)).not.toBeNull();

		await resize(compact, 1280, 800);
		expect(ownEdit(compact)).toBeUndefined();
		expect(menuEdit(compact)).not.toBeNull();

		await resize(compact, 390, 844);
		expect(ownEdit(compact)).toBeUndefined();
		expect(menuEdit(compact)).not.toBeNull();
	} finally {
		compact.remove();
		await page.viewport(innerWidth, innerHeight);
	}
});

test("la nota de la tarjeta se lee junto a sus fechas", async () => {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.note = "3 days left";
	const card = await mount(event(), "u1", el);

	expect(card.shadowRoot?.querySelector(".meta .note")?.textContent).toBe(
		"3 days left",
	);
	card.remove();
});

test("la tarjeta compacta no ofrece «Más información»: la fila sigue en una línea", async () => {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = true;
	const compact = await mount(
		event({ infoUrl: "https://feria.example/info" }),
		"u1",
		el,
	);
	expect(compact.shadowRoot?.querySelector("[data-info-url]")).toBeNull();
	compact.remove();
});

// ── «More information» and links in the description (GH-785) ────────────────

test("con enlace de más información, la tarjeta lo ofrece en otra pestaña", async () => {
	const el = await mount(event({ infoUrl: "https://feria.example/info" }));

	const link = el.shadowRoot?.querySelector<HTMLElement>("[data-info-url]");
	expect(link?.getAttribute("href")).toBe("https://feria.example/info");
	expect(link?.getAttribute("target")).toBe("_blank");
	expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
	expect(link?.textContent).toContain("More information");
	el.remove();
});

test("sin enlace de más información no hay botón", async () => {
	const el = await mount(event());
	expect(el.shadowRoot?.querySelector("[data-info-url]")).toBeNull();
	el.remove();
});

test("las URL de la descripción son enlaces; el resto, texto", async () => {
	const el = await mount(
		event({
			description:
				"Entradas en https://tickets.example/a. <b>No</b> javascript:alert(1)",
		}),
	);

	const description = el.shadowRoot?.querySelector(".description");
	const links = [...(description?.querySelectorAll("a") ?? [])];
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"https://tickets.example/a",
	]);
	expect(links[0]?.getAttribute("target")).toBe("_blank");
	expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
	// The markup stays text: nothing in the description is parsed as HTML.
	expect(description?.querySelector("b")).toBeNull();
	expect(description?.textContent).toBe(
		"Entradas en https://tickets.example/a. <b>No</b> javascript:alert(1)",
	);
	el.remove();
});
