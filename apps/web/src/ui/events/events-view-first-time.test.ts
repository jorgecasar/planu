import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import { afterEach, expect, test, vi } from "vitest";
import { initLocale } from "../../i18n/localization.js";
import "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

type ViewProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
	eventsSnapshot:
		| { status: "loading" | "ready" | "error"; events: unknown[] }
		| undefined;
	user: { uid: string } | null | undefined;
	aiAvailable: boolean;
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

/** Dispatches a `planu-filters-change` the way `planu-event-filters` does. */
async function setFilters(
	view: ViewProbe,
	change: { searchTerm?: string },
): Promise<void> {
	view.shadowRoot?.querySelector("planu-event-filters")?.dispatchEvent(
		new CustomEvent("planu-filters-change", {
			detail: { searchTerm: "", ownership: "all", tags: [], ...change },
		}),
	);
	await view.updateComplete;
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test("sin planes no se muestran ni el buscador, ni los filtros ni la exportación del calendario", async () => {
	const view = await mountView("ready", []);
	try {
		expect(view.shadowRoot?.querySelector("planu-event-filters")).toBeNull();
		expect(view.shadowRoot?.querySelector("planu-calendar-export")).toBeNull();
		expect(
			view.shadowRoot?.querySelector('wa-input[type="search"]'),
		).toBeNull();
	} finally {
		view.remove();
	}
});

test("sin planes, en español: «Apunta tu primer plan», «Nuevo plan», IA y ejemplo", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	await initLocale();
	const view = await mountView("ready", []);
	view.aiAvailable = true;
	await view.updateComplete;
	try {
		const empty = view.shadowRoot?.querySelector("planu-empty-state");
		expect(empty).not.toBeNull();
		expect(empty?.shadowRoot?.textContent ?? "").toContain(
			"Apunta tu primer plan",
		);
		const buttons = [
			...(empty?.shadowRoot?.querySelectorAll("wa-button") ?? []),
		].map((button) => button.textContent?.trim() ?? "");
		expect(buttons).toContain("Nuevo plan");
		expect(buttons).toContain("Generar con IA");
		expect(buttons).toContain("O prueba con un evento de ejemplo");
	} finally {
		view.remove();
	}
});

test("mientras se cargan los planes, los filtros se siguen mostrando y no hay exportación del calendario", async () => {
	for (const status of ["loading", undefined] as const) {
		const view = await mountView(status);
		try {
			expect(
				view.shadowRoot?.querySelector("planu-event-filters"),
			).not.toBeNull();
			expect(
				view.shadowRoot?.querySelector("planu-calendar-export"),
			).toBeNull();
		} finally {
			view.remove();
		}
	}
});

test("si hay planes, los filtros se muestran sin exportación del calendario", async () => {
	const view = await mountView("ready", [stored("a")]);
	try {
		expect(
			view.shadowRoot?.querySelector("planu-event-filters"),
		).not.toBeNull();
		expect(view.shadowRoot?.querySelector("planu-calendar-export")).toBeNull();
	} finally {
		view.remove();
	}
});

test("una busqueda sin resultados no quita los filtros y no muestra exportación del calendario", async () => {
	const view = await mountView("ready", [stored("a")]);
	try {
		await setFilters(view, { searchTerm: "MARKER_NO_RESULTADOS_HU1256" });
		expect(
			view.shadowRoot?.querySelector("planu-event-filters"),
		).not.toBeNull();
		expect(view.shadowRoot?.querySelector("planu-calendar-export")).toBeNull();
	} finally {
		view.remove();
	}
});
