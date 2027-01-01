import { afterEach, expect, test, vi } from "vitest";
import "./event-route.js";
import type { PlanuEventRoute } from "./event-route.js";
import { parseEventRoute } from "./event-route.js";

test("parseEventRoute: «new» gana a un id, y cualquier otra forma no es una ruta", () => {
	expect(parseEventRoute("new")).toEqual({ kind: "new" });
	expect(parseEventRoute("abc/edit")).toEqual({ kind: "edit", id: "abc" });
	expect(parseEventRoute("abc")).toEqual({ kind: "show", id: "abc" });
	for (const rest of ["", "abc/other", "abc/edit/more", "new/edit"]) {
		expect(parseEventRoute(rest)).toEqual({ kind: "unknown" });
	}
});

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

type RouteProbe = HTMLElement &
	Pick<PlanuEventRoute, "updateComplete" | "requestUpdate"> & {
		eventsSnapshot: unknown;
		user: unknown;
	};

let mounted: RouteProbe | undefined;
afterEach(() => {
	mounted?.remove();
	mounted = undefined;
});

async function mount(
	rest: string,
	snapshot: unknown = { status: "ready", events: [stored("mine")] },
): Promise<{ el: RouteProbe; navigations: unknown[] }> {
	window.history.replaceState(null, "", `/app/events/${rest}`);
	const el = document.createElement(
		"planu-event-route",
	) as unknown as RouteProbe;
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);
	el.eventsSnapshot = snapshot;
	el.user = { uid: "u1" };
	document.body.append(el);
	mounted = el;
	await el.updateComplete;
	return { el, navigations };
}

test("atrás y adelante entre dos de estas páginas releen la dirección", async () => {
	const { el } = await mount("mine/edit");
	window.history.replaceState(null, "", "/app/events/new");
	window.dispatchEvent(new PopStateEvent("popstate"));
	await el.updateComplete;
	expect(el.querySelector("planu-new-event-page")).not.toBeNull();
});

test("«new» pinta la página de evento nuevo en el DOM ligero", async () => {
	const { el } = await mount("new");
	expect(el.querySelector("planu-new-event-page")).not.toBeNull();
});

test(":id/edit de un evento propio abre el editor con ese evento", async () => {
	const { el } = await mount("mine/edit");
	const editor = el.querySelector("planu-event-editor") as
		| (HTMLElement & { open: boolean; event: { id: string } | undefined })
		| null;
	expect(editor?.open).toBe(true);
	expect(editor?.event?.id).toBe("mine");
});

test("quien tiene rol de editor también llega a editar el evento", async () => {
	const shared = stored("shared", {
		userId: "u2",
		memberIds: ["u1", "u2"],
		roles: { u1: "editor" },
	});
	const edit = await mount("shared/edit", {
		status: "ready",
		events: [shared],
	});
	expect(edit.navigations).toEqual([]);
	expect(edit.el.querySelector("planu-event-editor")).not.toBeNull();
});

test("guardar o cancelar la edición vuelve a la página del evento sin apilar historial", async () => {
	const { el, navigations } = await mount("mine/edit");
	el.querySelector("planu-event-editor")?.dispatchEvent(
		new CustomEvent("planu-editor-close"),
	);
	expect(navigations).toEqual([{ path: "/app/events/mine", replace: true }]);
});

test("al navegar entre dos de estas páginas relee la dirección", async () => {
	const { el } = await mount("mine/edit");
	// The shell changes the address after the event has bubbled past the route.
	el.addEventListener("planu-navigate", (e) =>
		window.history.replaceState(null, "", (e as CustomEvent).detail.path),
	);
	el.querySelector("planu-event-editor")?.dispatchEvent(
		new CustomEvent("planu-editor-close"),
	);
	await vi.waitFor(
		() => expect(el.querySelector("planu-event-page")).not.toBeNull(),
		{ timeout: 5000 },
	);
	expect(el.querySelector("planu-event-editor")).toBeNull();
});

/** The page arrives in its own chunk: wait for it to be on screen. */
const pageOf = async (el: RouteProbe) => {
	await vi.waitFor(
		() => expect(el.querySelector("planu-event-page")).not.toBeNull(),
		{ timeout: 5000 },
	);
	return el.querySelector("planu-event-page") as HTMLElement & {
		event: { id: string };
	};
};

test(":id enseña la página del evento, suyo o compartido, sin redirigir", async () => {
	const theirs = stored("theirs", {
		userId: "u2",
		memberIds: ["u1", "u2"],
		roles: { u1: "viewer" },
	});
	const snapshot = { status: "ready", events: [stored("mine"), theirs] };

	for (const id of ["mine", "theirs"]) {
		const { el, navigations } = await mount(id, snapshot);
		expect((await pageOf(el)).event.id).toBe(id);
		expect(navigations).toEqual([]);
		el.remove();
	}
});

test("editar el evento de otro sin permiso lleva a la lista", async () => {
	const theirs = stored("theirs", {
		userId: "u2",
		memberIds: ["u1", "u2"],
		roles: { u1: "viewer" },
	});
	const editOther = await mount("theirs/edit", {
		status: "ready",
		events: [theirs],
	});
	expect(editOther.navigations).toEqual([{ path: "/app", replace: true }]);
});

test("al borrar o salir desde la página, cuando el evento desaparece vuelve a la lista", async () => {
	const { el, navigations } = await mount("mine");
	const page = await pageOf(el);
	page.dispatchEvent(
		new CustomEvent("planu-event-removing", {
			detail: { id: "mine" },
			bubbles: true,
			composed: true,
		}),
	);
	el.eventsSnapshot = { status: "ready", events: [] };
	el.requestUpdate();
	await el.updateComplete;
	expect(navigations).toEqual([{ path: "/app", replace: true }]);
});

test("si el evento desaparece sin que lo borre esta página, lo dice", async () => {
	const { el, navigations } = await mount("mine");
	await pageOf(el);
	el.eventsSnapshot = { status: "ready", events: [] };
	el.requestUpdate();
	await el.updateComplete;
	expect(el.querySelector("h2")?.textContent).toMatch(/Plan not found/);
	expect(navigations).toEqual([]);
});

test("un id que no existe enseña «Plan no encontrado» con el enlace ‹ Planes a la lista", async () => {
	for (const rest of ["nope/edit", "nope", "nope/other"]) {
		const { el, navigations } = await mount(rest);
		expect(el.querySelector("h2")?.textContent).toMatch(
			/Plan not found|Plan no encontrado/,
		);
		const back = el.querySelector("a[href='/app']");
		expect(back).not.toBeNull();
		expect(back?.textContent?.replace(/\s+/g, " ").trim()).toBe("‹ Plans");
		expect(back?.querySelector('[aria-hidden="true"]')?.textContent).toBe("‹");
		expect(navigations).toEqual([]);
		el.remove();
	}
});

test("mientras cargan los eventos, espera: ni editor ni «no encontrado»", async () => {
	const { el, navigations } = await mount("mine/edit", {
		status: "loading",
		events: [],
	});
	expect(el.querySelector("wa-spinner")).not.toBeNull();
	expect(el.querySelector("h2")).toBeNull();

	// `@consume` asks for the update itself; a direct assignment does not.
	el.eventsSnapshot = { status: "ready", events: [stored("mine")] };
	el.requestUpdate();
	await vi.waitFor(() =>
		expect(
			(el.querySelector("planu-event-editor") as { open?: boolean } | null)
				?.open,
		).toBe(true),
	);
	expect(navigations).toEqual([]);
});
