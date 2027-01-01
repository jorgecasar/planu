import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import esXlf from "../../../xliff/es.xlf?raw";
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import type { NotificationPermissionPort } from "../../application/ports/notification-permission.js";
import {
	type NotificationSettingsPort,
	notificationSettingsContext,
} from "../../application/ports/notification-settings.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import type { SessionUser } from "../../application/ports/session.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import { initLocale } from "../../i18n/localization.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const USER: SessionUser = {
	uid: "MARKER_HU1411_PUSH_UID",
	email: "marker-hu1411@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function cardRoot(el: Element): ParentNode {
	return el.shadowRoot ?? el;
}

function visibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const value = node.textContent?.trim();
			if (value) parts.push(value);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (el.tagName === "STYLE" || el.getAttribute("aria-hidden") === "true")
			return;
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

async function mount(options?: {
	heading?: string;
	eventAlerts?: boolean;
}): Promise<LitElement> {
	const permission: NotificationPermissionPort = {
		state: () => "default",
		request: async () => "default",
	};
	const settings: NotificationSettingsPort = {
		load: async () => defaultNotificationSettings(),
		save: async () => undefined,
	};
	const push: PushRegistrationPort = {
		register: async () => undefined,
		unregister: async () => undefined,
	};
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: settings,
	});
	new ContextProvider(host, {
		context: notificationPermissionContext,
		initialValue: async () => permission,
	});
	new ContextProvider(host, {
		context: pushRegistrationContext,
		initialValue: push,
	});
	document.body.append(host);

	await import("./push-ask-card.js");
	const el = document.createElement("planu-push-ask-card") as LitElement & {
		heading: string;
		eventAlerts: boolean;
	};
	if (options?.heading) el.heading = options.heading;
	if (options?.eventAlerts) el.eventAlerts = true;
	host.append(el);
	await vi.waitFor(() => {
		expect(visibleText(cardRoot(el))).not.toBe("");
	});
	await el.updateComplete;
	return el;
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
	vi.restoreAllMocks();
});

test("push ask card and inbox wording use Avisos/Bandeja in Spanish (HU-1411)", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const el = await mount();
	const text = visibleText(cardRoot(el));
	const title = cardRoot(el).querySelector("strong")?.textContent?.trim() ?? "";

	// Invitation title must use "Avisos".
	expect(title).toBe("Avisos de invitaciones");
	expect(text).toContain("ajustes de avisos");
	expect(text).not.toMatch(
		/Notificaciones de invitaciones|ajustes de notificaciones/,
	);
	el.remove();

	// Event-alerts variant must also use "Avisos" (same word as rest of UI, id sn).
	const events = await mount({ eventAlerts: true });
	const eventsTitle =
		cardRoot(events).querySelector("strong")?.textContent?.trim() ?? "";
	expect(eventsTitle).toBe("Avisos");
	expect(visibleText(cardRoot(events))).toContain("ajustes de avisos");
	events.remove();

	const custom = await mount({ heading: "MARKER_CUSTOM_HEADING" });
	const customTitle =
		cardRoot(custom).querySelector("strong")?.textContent?.trim() ?? "";
	expect(customTitle).toBe("MARKER_CUSTOM_HEADING");
	custom.remove();

	// "Go to your inbox" must translate as "Ir a la bandeja" (not "bandeja de entrada").
	const xlf = String(esXlf);
	const inboxSource = "<source>Go to your inbox</source>";
	const start = xlf.indexOf(inboxSource);
	expect(start).toBeGreaterThan(-1);
	const slice = xlf.slice(start, start + 220);
	expect(slice).toContain("<target>Ir a la bandeja</target>");
	expect(slice).not.toContain("bandeja de entrada");
});
