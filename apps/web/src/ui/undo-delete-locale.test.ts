import { ContextProvider } from "@lit/context";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import {
	eventRepositoryContext,
	eventsContext,
	userContext,
} from "../application/context.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import type { SessionUser } from "../application/ports/session.js";
import type { StoredEvent } from "../domain/event.js";
import { initLocale } from "../i18n/localization.js";
import "./app-shell.js";
import type { PlanuApp } from "./app-shell.js";
import { deepQueryAll } from "./deep-query.js";

const MARKER_PLAN_ID = "MARKER_PLAN_ES_HU1181";
const MARKER_UID = "MARKER_UID_ES_HU1181";

const verifiedUser: SessionUser = {
	uid: MARKER_UID,
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const sampleEvent: StoredEvent = {
	id: MARKER_PLAN_ID,
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: MARKER_UID,
	memberIds: [MARKER_UID],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
};

let host: HTMLDivElement | undefined;

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	host?.remove();
	host = undefined;
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español, al borrar aparece Plan borrado con Deshacer", async () => {
	window.history.pushState({}, "", `/app/events/${MARKER_PLAN_ID}`);
	host = document.createElement("div");
	const repository: EventRepositoryPort = {
		create: vi.fn().mockResolvedValue({ id: "created" }),
		update: vi.fn().mockResolvedValue(undefined),
		delete: vi.fn().mockResolvedValue(undefined),
		leave: vi.fn().mockResolvedValue(undefined),
	};
	new ContextProvider(host, {
		context: userContext,
		initialValue: verifiedUser,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [sampleEvent] },
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: repository,
	});
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	document.body.append(host);

	const deleteButton = await vi.waitFor(
		() => {
			const page = deepQueryAll(host as HTMLElement, "planu-event-page")[0];
			const btn = page?.shadowRoot?.querySelector<HTMLElement>(
				'[data-action="delete"]',
			);
			if (!btn) throw new Error("delete button not ready");
			return btn;
		},
		{ timeout: 5000 },
	);

	deleteButton.click();

	const toast = await vi.waitFor(() => {
		const found = deepQueryAll<HTMLElement>(
			app.shadowRoot ?? app,
			'[role="status"]',
		).find((el) => /plan borrado/i.test(el.textContent ?? ""));
		expect(found).toBeDefined();
		return found as HTMLElement;
	});

	expect(toast.textContent).toContain("Plan borrado");
	const buttons = deepQueryAll<HTMLElement>(toast, "button, wa-button").map(
		(b) => b.textContent?.trim(),
	);
	expect(buttons).toContain("Deshacer");
});
