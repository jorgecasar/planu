import { ContextProvider } from "@lit/context";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	eventsContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-page.js";
import "./event-route.js";
import type { PlanuEventEditor } from "./event-editor.js";
import type { PlanuEventPage } from "./event-page.js";
import type { PlanuEventRoute } from "./event-route.js";

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

function samplePlan(overrides: Partial<StoredEvent> = {}): StoredEvent {
	return {
		id: "e1",
		title: "MARKER_CONCIERTO",
		description: "MARKER_DESCRIPCION",
		location: "MARKER_TEATRO",
		infoUrl: "https://example.com/MARKER_INFO",
		tags: ["música"],
		kind: "window",
		plannedDurationMin: 90,
		startDate: new Date(2026, 5, 1, 18, 0),
		endDate: new Date(2026, 5, 30, 23, 0),
		allDay: false,
		plannedAt: new Date(2026, 5, 12, 20, 0),
		imageUrl: "",
		userId: "u1",
		memberIds: ["u1", "u2"],
		roles: { u2: "viewer" },
		isPublic: false,
		createdAt: null,
		...overrides,
	};
}

function makeUser(uid: string): SessionUser {
	return {
		uid,
		email: `${uid}@example.com`,
		emailVerified: true,
		displayName: uid,
		photoURL: null,
		provider: "password",
	};
}

function findEditor(route: PlanuEventRoute): PlanuEventEditor | null {
	const direct = route.querySelector<PlanuEventEditor>("planu-event-editor");
	if (direct?.open) return direct;
	const newPage = route.querySelector("planu-new-event-page");
	const inNewPage =
		newPage?.shadowRoot?.querySelector<PlanuEventEditor>(
			"planu-event-editor",
		) ?? null;
	if (inNewPage?.open) return inNewPage;
	const eventPage = route.querySelector("planu-event-page");
	const inEventPage =
		eventPage?.shadowRoot?.querySelector<PlanuEventEditor>(
			"planu-event-editor",
		) ?? null;
	return inEventPage?.open ? inEventPage : null;
}

test("en español, el menú ⋯ ofrece «Repetir» tanto al dueño como al lector", async () => {
	const ownerPage = document.createElement(
		"planu-event-page",
	) as PlanuEventPage;
	ownerPage.event = samplePlan();
	(ownerPage as unknown as { user: unknown }).user = makeUser("u1");
	document.body.append(ownerPage);
	await ownerPage.updateComplete;

	expect(
		ownerPage.shadowRoot
			?.querySelector('wa-dropdown [data-action="repeat"]')
			?.textContent?.trim(),
	).toBe("Repetir");

	const viewerPage = document.createElement(
		"planu-event-page",
	) as PlanuEventPage;
	viewerPage.event = samplePlan();
	(viewerPage as unknown as { user: unknown }).user = makeUser("u2");
	document.body.append(viewerPage);
	await viewerPage.updateComplete;

	expect(
		viewerPage.shadowRoot
			?.querySelector('wa-dropdown [data-action="repeat"]')
			?.textContent?.trim(),
	).toBe("Repetir");
});

test("en español, al repetir se abre el editor de un plan nuevo con textos traducidos que dicen «plan»", async () => {
	const plan = samplePlan();
	window.history.replaceState(null, "", `/app/events/${plan.id}`);
	const repository: EventRepositoryPort = {
		create: vi.fn(async () => ({ id: "MARKER_NEW" })),
		update: vi.fn(async () => {}),
		delete: vi.fn(async () => {}),
		leave: vi.fn(async () => {}),
	};

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [plan] },
	});
	new ContextProvider(host, {
		context: userContext,
		initialValue: makeUser("u1"),
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: repository,
	});
	const route = document.createElement("planu-event-route") as PlanuEventRoute;
	route.addEventListener("planu-navigate", (domEvent) => {
		const { path } = (domEvent as CustomEvent<{ path: string }>).detail;
		window.history.replaceState(null, "", path);
	});
	host.append(route);
	document.body.append(host);
	await route.updateComplete;

	let page: PlanuEventPage | null = null;
	await vi.waitFor(
		() => {
			page = route.querySelector("planu-event-page");
			if (!page) throw new Error("planu-event-page not mounted");
		},
		{ timeout: 5000 },
	);
	const mountedPage = page as unknown as PlanuEventPage;
	await mountedPage.updateComplete;

	mountedPage.shadowRoot
		?.querySelector<HTMLElement>('wa-dropdown [slot="trigger"]')
		?.click();
	await mountedPage.updateComplete;
	const repeatItem = mountedPage.shadowRoot?.querySelector<HTMLElement>(
		'wa-dropdown [data-action="repeat"]',
	);
	expect(repeatItem).not.toBeNull();
	if (!repeatItem) return;
	repeatItem.click();
	await mountedPage.updateComplete;

	let editor: PlanuEventEditor | null = null;
	await vi.waitFor(
		() => {
			editor = findEditor(route);
			if (!editor) throw new Error("editor did not open");
		},
		{ timeout: 5000 },
	);
	const opened = editor as unknown as PlanuEventEditor;
	await opened.updateComplete;

	expect(
		opened.shadowRoot?.querySelector("section")?.getAttribute("aria-label"),
	).toBe("Nuevo plan");
	expect(
		opened.shadowRoot
			?.querySelector('wa-button[type="submit"]')
			?.textContent?.trim(),
	).toBe("Guardar plan");

	const visibleText = opened.shadowRoot?.textContent ?? "";
	expect(visibleText).not.toMatch(/\beventos?\b/i);
	expect(visibleText).not.toMatch(/generated by ai|generado con ia/i);
});
