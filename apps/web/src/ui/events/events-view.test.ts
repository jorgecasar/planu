import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { ContextProvider } from "@lit/context";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { INBOX_PATH } from "../../domain/inbox-path.js";
import { initLocale } from "../../i18n/localization.js";
import "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

/**
 * The toolbar in Spanish, where the labels are longest: "Fecha, lo más
 * próximo primero" is what used to be cut inside the sort select.
 */
let el: HTMLElement;

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");
	el = document.createElement("planu-events-view");
	document.body.append(el);
	await (el as HTMLElement & { updateComplete: Promise<unknown> })
		.updateComplete;
});

afterAll(() => {
	el.remove();
	vi.restoreAllMocks();
});

/** Finds the search field whether it sits in events-view or event-filters. */
function findSearch(view: Element): HTMLElement | null {
	const inView = view.shadowRoot?.querySelector<HTMLElement>(
		'wa-input[type="search"]',
	);
	if (inView) return inView;
	const filters = view.shadowRoot?.querySelector("planu-event-filters");
	return (
		filters?.shadowRoot?.querySelector<HTMLElement>(
			'wa-input[type="search"]',
		) ?? null
	);
}

/** Walks shadow roots from `view` to collect the focused host chain. */
function activeChain(view: Element): Element[] {
	const chain: Element[] = [];
	let current = view.shadowRoot?.activeElement ?? null;
	while (current) {
		chain.push(current);
		current = current.shadowRoot?.activeElement ?? null;
	}
	return chain;
}

test("sin selector de orden ni exportación del calendario en la lista", () => {
	const filters = el.shadowRoot?.querySelector("planu-event-filters");
	const exporter = el.shadowRoot?.querySelector("planu-calendar-export");

	expect(exporter).toBeNull();
	expect(
		filters?.shadowRoot?.querySelector("planu-calendar-export"),
	).toBeNull();
	expect(el.shadowRoot?.querySelector('wa-select[name="sort"]')).toBeNull();
	expect(el.shadowRoot?.querySelector("wa-select")).toBeNull();
	expect(
		filters?.shadowRoot?.querySelector('wa-select[name="sort"]'),
	).toBeNull();
});

test("la lista con planes tampoco ofrece exportar el calendario", async () => {
	const view = await mountView("ready", [stored("a")]);
	try {
		expect(view.shadowRoot?.querySelector("planu-calendar-export")).toBeNull();
		const filters = view.shadowRoot?.querySelector("planu-event-filters");
		expect(
			filters?.shadowRoot?.querySelector("planu-calendar-export"),
		).toBeNull();
	} finally {
		view.remove();
	}
});

test("la barra no repite el «Nuevo plan» de la cabecera", () => {
	expect(el.shadowRoot?.querySelector(".toolbar wa-button")).toBeNull();
});

type AiProbe = HTMLElement & {
	aiAvailable: boolean;
	updateComplete: Promise<unknown>;
	connectedCallback(): unknown;
};

async function mountWithLanguageModel(
	availability: () => Promise<string>,
): Promise<AiProbe> {
	Object.defineProperty(globalThis, "LanguageModel", {
		value: { availability },
		configurable: true,
		writable: true,
	});
	const probe = document.createElement(
		"planu-events-view",
	) as unknown as AiProbe;
	document.body.append(probe);
	await probe.updateComplete;
	return probe;
}

test("connectedCallback is synchronous and returns no promise", () => {
	const probe = document.createElement(
		"planu-events-view",
	) as unknown as AiProbe;
	expect(probe.connectedCallback()).toBeUndefined();
});

test("aiAvailable turns true once the check resolves available", async () => {
	const probe = await mountWithLanguageModel(async () => "available");
	await vi.waitFor(() => expect(probe.aiAvailable).toBe(true));
	probe.remove();
});

test("aiAvailable stays false while pending and when unavailable", async () => {
	let release: (value: string) => void = () => undefined;
	const pending = new Promise<string>((resolve) => {
		release = resolve;
	});
	const probe = await mountWithLanguageModel(() => pending);
	expect(probe.aiAvailable).toBe(false);
	release("unavailable");
	await pending;
	await probe.updateComplete;
	expect(probe.aiAvailable).toBe(false);
	probe.remove();
});

// ── What the list shows, and what the toolbar and the editor do ──────────────

type ViewProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
	eventsSnapshot: unknown;
	user: unknown;
};

const stored = (id: string, overrides: Record<string, unknown> = {}) => ({
	id,
	title: `Evento ${id}`,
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

async function mountView(
	status: "loading" | "ready" | "error" | undefined,
	events: ReturnType<typeof stored>[] = [],
): Promise<ViewProbe> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.eventsSnapshot = status ? { status, events } : undefined;
	view.user = { uid: "u1" };
	document.body.append(view);
	await view.updateComplete;
	return view;
}

/** What `planu-event-filters` reports when the person narrows the list. */
async function filter(
	view: ViewProbe,
	change: { searchTerm?: string; ownership?: string; tags?: string[] },
): Promise<void> {
	view.shadowRoot?.querySelector("planu-event-filters")?.dispatchEvent(
		new CustomEvent("planu-filters-change", {
			detail: { searchTerm: "", ownership: "all", tags: [], ...change },
		}),
	);
	await view.updateComplete;
}

const emptyMessage = (view: ViewProbe) =>
	view.shadowRoot?.querySelector(".empty p")?.textContent?.trim();

test("sin conexión con los datos, la vista avisa con una alerta", async () => {
	const view = await mountView("error");
	const alert = view.shadowRoot?.querySelector('wa-callout[role="alert"]');
	expect(alert?.textContent?.replace(/\s+/g, " ").trim()).toBe(
		"No se pudieron cargar tus eventos. Revisa la conexión y recarga la página. Recargar",
	);
	view.remove();
});

test("mientras cargan los eventos se pintan seis esqueletos, no una lista vacía", async () => {
	for (const status of ["loading", undefined] as const) {
		const view = await mountView(status);
		expect(view.shadowRoot?.querySelectorAll("wa-skeleton")).toHaveLength(6);
		expect(view.shadowRoot?.querySelector(".empty")).toBeNull();
		view.remove();
	}
});

test("cada filtro que vacía la lista dice su propio motivo", async () => {
	const view = await mountView("ready", [stored("a")]);

	await filter(view, { ownership: "shared" });
	expect(emptyMessage(view)).toBe(
		"Todavía nadie ha compartido un evento contigo.",
	);

	await filter(view, { ownership: "mine", searchTerm: "zzz" });
	expect(emptyMessage(view)).toBe(
		"Ningún evento coincide con la búsqueda, las etiquetas o el filtro de fechas.",
	);

	view.eventsSnapshot = {
		status: "ready",
		events: [stored("b", { userId: "u2", memberIds: ["u1", "u2"] })],
	};
	await filter(view, { ownership: "mine" });
	expect(emptyMessage(view)).toBe("Todavía no has creado ningún evento.");
	view.remove();
});

test("sin ningún evento se ofrece crear uno, y «probar un ejemplo» lleva a la página de nuevo evento", async () => {
	const view = await mountView("ready");
	const seen = navigations(view);
	const empty = view.shadowRoot?.querySelector("planu-empty-state");
	expect(empty).not.toBeNull();

	empty?.dispatchEvent(new CustomEvent("planu-try-sample"));
	expect(seen).toEqual([{ path: "/app/events/new?mode=sample" }]);
	view.remove();
});

test("con invitaciones pendientes no dice «no tienes eventos» ni ofrece crear el primero (GH-791)", async () => {
	let announce: (invites: ReceivedInvite[]) => void = () => undefined;
	const watchReceivedInvites = vi.fn((_uid: string, next: typeof announce) => {
		announce = next;
		return () => undefined;
	});
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: "u1",
			email: "u1@example.com",
			displayName: "U1",
			photoURL: null,
			emailVerified: true,
			provider: "password",
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [] },
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => undefined,
	});
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: { watchReceivedInvites } as unknown as SharingPort,
	});
	document.body.append(host);

	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	try {
		host.append(view);
		await view.updateComplete;

		expect(watchReceivedInvites).toHaveBeenCalledWith(
			"u1",
			expect.any(Function),
		);
		expect(
			view.shadowRoot?.querySelector("planu-invitations-inbox"),
		).toBeNull();

		announce([
			{
				id: "inv-1",
				eventId: "event-inv-1",
				eventTitle: "Evento invitado",
				inviteeUid: "u1",
				invitedByName: "Ana",
				role: "viewer",
			},
		]);
		await view.updateComplete;
		expect(view.shadowRoot?.querySelector("planu-empty-state")).toBeNull();
		expect(emptyMessage(view)).toBe(
			"Acepta la invitación para ver su evento aquí.",
		);
		const link = view.shadowRoot?.querySelector<HTMLAnchorElement>(
			`.empty a[href="${INBOX_PATH}"]`,
		);
		expect(link).not.toBeNull();
		expect(link?.textContent?.trim()).toBe("Ir a la bandeja de entrada");

		announce([]);
		await view.updateComplete;
		expect(view.shadowRoot?.querySelector("planu-empty-state")).not.toBeNull();
		expect(
			view.shadowRoot?.querySelector(`.empty a[href="${INBOX_PATH}"]`),
		).toBeNull();
	} finally {
		host.remove();
	}
});

/** Collects what the view asks the shell to navigate to. */
function navigations(view: ViewProbe): unknown[] {
	const seen: unknown[] = [];
	view.addEventListener("planu-navigate", (e) =>
		seen.push((e as CustomEvent).detail),
	);
	return seen;
}

test("desde el estado vacío, crear va a mano y la IA a las opciones de /app/events/new", async () => {
	const view = await mountView("ready");
	const seen = navigations(view);
	const empty = view.shadowRoot?.querySelector("planu-empty-state");

	empty?.dispatchEvent(new CustomEvent("planu-create-event"));
	empty?.dispatchEvent(new CustomEvent("planu-open-generator"));

	expect(seen).toEqual([
		{ path: "/app/events/new?mode=manual" },
		{ path: "/app/events/new" },
	]);
	view.remove();
});

test("editar desde una tarjeta lleva a su página de edición", async () => {
	const event = stored("a");
	const view = await mountView("ready", [event]);
	const seen = navigations(view);
	view.dispatchEvent(new CustomEvent("planu-edit-event", { detail: event }));
	await view.updateComplete;
	expect(seen).toEqual([{ path: "/app/events/a/edit" }]);
	view.remove();
});

test("no hay selector de orden", async () => {
	const view = await mountView("ready", [stored("a")]);
	try {
		expect(view.shadowRoot?.querySelector("wa-select")).toBeNull();
	} finally {
		view.remove();
	}
});

test("una preferencia antigua de orden en localStorage no rompe la vista ni cambia el orden de los grupos", async () => {
	const now = new Date();
	const tomorrow = new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate() + 1,
		12,
		0,
	);
	const earlierInMonth = new Date(
		now.getFullYear(),
		now.getMonth() + 2,
		10,
		12,
		0,
	);
	const laterInMonth = new Date(
		now.getFullYear(),
		now.getMonth() + 2,
		20,
		12,
		0,
	);

	localStorage.setItem("planu.events.view", "grid");
	localStorage.setItem("planu.events.sort", "title:asc");

	const view = await mountView("ready", [
		stored("next", {
			title: "MARKER_NEXT_HU1202",
			startDate: tomorrow,
			endDate: tomorrow,
		}),
		stored("late", {
			title: "Alfa MARKER_LATE_HU1202",
			startDate: laterInMonth,
			endDate: laterInMonth,
		}),
		stored("early", {
			title: "Zeta MARKER_EARLY_HU1202",
			startDate: earlierInMonth,
			endDate: earlierInMonth,
		}),
	]);
	try {
		expect(view.shadowRoot?.querySelector('wa-select[name="sort"]')).toBeNull();
		const groups = view.shadowRoot?.querySelector<
			HTMLElement & { updateComplete: Promise<unknown> }
		>("planu-event-groups");
		expect(groups).not.toBeNull();
		await groups?.updateComplete;
		const cards = [
			...(groups?.shadowRoot?.querySelectorAll<
				HTMLElement & { event: { id: string } }
			>("planu-event-card") ?? []),
		];
		expect(cards.map((card) => card.event.id)).toEqual([
			"next",
			"early",
			"late",
		]);
	} finally {
		view.remove();
		localStorage.removeItem("planu.events.view");
		localStorage.removeItem("planu.events.sort");
	}
});

test("aiAvailable is not written once the element is disconnected", async () => {
	let release: (value: string) => void = () => undefined;
	const pending = new Promise<string>((resolve) => {
		release = resolve;
	});
	const probe = await mountWithLanguageModel(() => pending);
	probe.remove();
	release("available");
	await pending;
	await vi.waitFor(() => expect(probe.aiAvailable).toBe(false));
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(probe.aiAvailable).toBe(false);
});

// ── Keyboard focus when an event card goes away (HU-698) ─────────────────────

test("with no card left to take the focus, a removal sends it to the search field", async () => {
	const search = findSearch(el);
	expect(search).not.toBeNull();

	el.dispatchEvent(
		new CustomEvent("planu-event-removing", {
			detail: { id: "gone" },
			bubbles: true,
			composed: true,
		}),
	);

	await vi.waitFor(() => expect(activeChain(el)).toContain(search));
});

// ── Drawer results button (HU-1257) ─────────────────────────────────────────

type FilterHost = HTMLElement & { updateComplete: Promise<unknown> };
type DrawerHost = HTMLElement & { open: boolean };
type CheckboxHost = HTMLElement & { updateComplete?: Promise<unknown> };

const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

async function mountViewForUser(
	uid: string,
	events: ReturnType<typeof stored>[],
): Promise<ViewProbe> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.eventsSnapshot = { status: "ready", events };
	view.user = { uid };
	document.body.append(view);
	await view.updateComplete;
	const filters = view.shadowRoot?.querySelector<FilterHost>(
		"planu-event-filters",
	);
	await filters?.updateComplete;
	return view;
}

async function openFiltersDrawer(view: ViewProbe): Promise<{
	filters: FilterHost;
	drawer: DrawerHost;
}> {
	const filters = view.shadowRoot?.querySelector<FilterHost>(
		"planu-event-filters",
	);
	if (!filters) throw new Error("planu-event-filters not found");
	await filters.updateComplete;
	const drawer = filters.shadowRoot?.querySelector<DrawerHost>("wa-drawer");
	if (!drawer) throw new Error("wa-drawer not found");
	const shown = new Promise((resolve) => {
		drawer.addEventListener("wa-after-show", resolve, { once: true });
	});
	filters.shadowRoot
		?.querySelector<HTMLElement>("wa-button.filters-toggle")
		?.click();
	await shown;
	await filters.updateComplete;
	return { filters, drawer };
}

async function toggleTag(
	view: ViewProbe,
	filters: FilterHost,
	tag: string,
): Promise<void> {
	const host = filters.shadowRoot?.querySelector<CheckboxHost>(
		`wa-checkbox[value="${tag}"]`,
	);
	if (!host) throw new Error(`Tag checkbox "${tag}" not found`);
	await host.updateComplete;
	host.shadowRoot?.querySelector("input")?.click();
	await settle();
	await filters.updateComplete;
	await view.updateComplete;
	await filters.updateComplete;
}

function drawerButtonByLabel(
	drawer: DrawerHost,
	label: string,
): HTMLElement | null {
	const buttons = drawer.querySelectorAll<HTMLElement>("wa-button, button");
	for (const button of buttons) {
		if (button.textContent?.replace(/\s+/g, " ").trim() === label) {
			return button;
		}
	}
	return null;
}

async function visibleCardIds(view: ViewProbe): Promise<string[]> {
	await view.updateComplete;
	const groups = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("planu-event-groups");
	if (!groups) return [];
	await groups.updateComplete;
	return [
		...(groups.shadowRoot?.querySelectorAll<
			HTMLElement & { event: { id: string } }
		>("planu-event-card") ?? []),
	].map((card) => card.event.id);
}

test("en español, el botón del cajón de filtros dice «Ver N planes», se actualiza en vivo y cierra el cajón", async () => {
	const uid = "MARKER_HU1257_ES_PLURAL";
	const view = await mountViewForUser(uid, [
		stored("a", { userId: uid, memberIds: [uid], tags: ["musica"] }),
		stored("b", { userId: uid, memberIds: [uid], tags: ["musica"] }),
		stored("c", { userId: uid, memberIds: [uid], tags: ["arte"] }),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		expect(drawerButtonByLabel(drawer, "Ver 3 planes")).not.toBeNull();

		await toggleTag(view, filters, "musica");
		const seeTwo = drawerButtonByLabel(drawer, "Ver 2 planes");
		expect(seeTwo).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "Ver 3 planes")).toBeNull();

		seeTwo?.click();
		await vi.waitFor(() => expect(drawer.open).toBe(false));
		expect(await visibleCardIds(view)).toEqual(["a", "b"]);
	} finally {
		view.remove();
	}
});

test("en español, con un solo resultado el botón dice «Ver 1 plan» en singular", async () => {
	const uid = "MARKER_HU1257_ES_SINGULAR";
	const view = await mountViewForUser(uid, [
		stored("a", { userId: uid, memberIds: [uid], tags: ["musica"] }),
		stored("b", { userId: uid, memberIds: [uid], tags: ["arte"] }),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		await toggleTag(view, filters, "arte");

		const seeOne = drawerButtonByLabel(drawer, "Ver 1 plan");
		expect(seeOne).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "Ver 1 planes")).toBeNull();

		seeOne?.click();
		await vi.waitFor(() => expect(drawer.open).toBe(false));
		expect(await visibleCardIds(view)).toEqual(["b"]);
	} finally {
		view.remove();
	}
});

test("en español, sin resultados el botón ofrece «Quitar filtros» y al pulsarlo limpia los filtros", async () => {
	const uid = "MARKER_HU1257_ES_EMPTY";
	const view = await mountViewForUser(uid, [
		stored("a", { userId: uid, memberIds: [uid], tags: ["musica"] }),
		stored("b", { userId: uid, memberIds: [uid], tags: ["arte"] }),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		await toggleTag(view, filters, "musica");
		await toggleTag(view, filters, "arte");

		const removeFilters = drawerButtonByLabel(drawer, "Quitar filtros");
		expect(removeFilters).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "Ver 0 planes")).toBeNull();

		removeFilters?.click();
		await settle();
		await filters.updateComplete;
		await view.updateComplete;
		await filters.updateComplete;

		expect(await visibleCardIds(view)).toEqual(["a", "b"]);
		expect(drawerButtonByLabel(drawer, "Quitar filtros")).toBeNull();
		expect(drawerButtonByLabel(drawer, "Ver 2 planes")).not.toBeNull();
	} finally {
		view.remove();
	}
});
