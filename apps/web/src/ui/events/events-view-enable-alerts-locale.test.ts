import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import type { NotificationPermissionState } from "../../application/ports/notification-permission.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import { initLocale } from "../../i18n/localization.js";
// The view must bring the card itself (statically or lazily): not imported here.
import "./events-view.js";
import type { PlanuEventsView } from "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cardOf = (view: PlanuEventsView) =>
	view.shadowRoot?.querySelector<LitElement>("planu-push-ask-card") ?? null;

/** The card's text without its `<style>`. */
const offerText = (view: PlanuEventsView) =>
	(cardOf(view)?.querySelector("section")?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
	vi.restoreAllMocks();
});

test("in Spanish, home offers «Activar avisos» and says it alerts about every event", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	await initLocale();

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: "MARKER_HU1073_ES_UID",
			email: "marker-hu1073-es@example.invalid",
			displayName: "Bea",
			photoURL: null,
			emailVerified: true,
			provider: "password",
		},
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [] } as EventsSnapshot,
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => {},
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: {
			load: async () => defaultNotificationSettings(),
			save: async () => {},
		} satisfies NotificationSettingsPort,
	});
	new ContextProvider(host, {
		context: notificationPermissionContext,
		initialValue: async () => ({
			state: (): NotificationPermissionState => "default",
			request: async (): Promise<NotificationPermissionState> => "default",
		}),
	});
	new ContextProvider(host, {
		context: pushRegistrationContext,
		initialValue: {
			register: async () => {},
			unregister: async () => {},
		} satisfies PushRegistrationPort,
	});
	document.body.append(host);
	const view = document.createElement("planu-events-view") as PlanuEventsView;
	host.append(view);
	for (let turn = 0; turn < 40 && offerText(view) === ""; turn++) {
		await view.updateComplete;
		await cardOf(view)?.updateComplete;
		await pause(25);
	}

	expect(offerText(view)).toMatch(/activar avisos/i);
	expect(offerText(view)).toMatch(
		/(todos (tus |los )?(eventos|planes)|cada (evento|plan))/i,
	);
});
