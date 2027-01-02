import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	notificationPermissionContext,
	userContext,
} from "../../application/context.js";
import type {
	NotificationPermissionPort,
	NotificationPermissionState,
} from "../../application/ports/notification-permission.js";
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

const CARD_MODULE = "./push-ask-card.js";
const CARD_TAG = "planu-push-ask-card";

const USER: SessionUser = {
	uid: "MARKER_HU955_I18N_UID",
	email: "marker-hu955-i18n@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const ENGLISH_UI_LEAK =
	/\b(turn on|not now|notifications?|invitations?|home screen|install|share|allow|enable)\b/i;

async function loadCard(): Promise<boolean> {
	try {
		await import(/* @vite-ignore */ CARD_MODULE);
		return customElements.get(CARD_TAG) !== undefined;
	} catch {
		// Module does not exist yet before implementation.
		return false;
	}
}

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
		if (
			el.tagName === "STYLE" ||
			el.getAttribute("aria-hidden") === "true" ||
			el.classList.contains("wa-visually-hidden")
		) {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

async function snapshotCard(permissionState: NotificationPermissionState) {
	const permission: NotificationPermissionPort = {
		state: () => permissionState,
		request: async () => permissionState,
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

	try {
		const el = document.createElement(CARD_TAG) as LitElement;
		host.append(el);
		await vi.waitFor(() => {
			if (visibleText(cardRoot(el)) === "") {
				throw new Error("push ask card is still empty");
			}
		});
		await el.updateComplete;

		const btns = [
			...cardRoot(el).querySelectorAll<HTMLElement>("button, wa-button"),
		].map((b) => b.textContent?.replace(/\s+/g, " ").trim() ?? "");

		return {
			text: visibleText(cardRoot(el)),
			buttons: btns,
		};
	} finally {
		host.remove();
	}
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("translates the card copy, Turn on / Not now buttons, and iPhone install guidance into Spanish", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const enAsk = await snapshotCard("default");
	const enInstall = await snapshotCard("needs-install");

	expect(enAsk.buttons.some((b) => /\bturn on\b/i.test(b))).toBe(true);
	expect(enAsk.buttons.some((b) => /\bnot now\b/i.test(b))).toBe(true);
	expect(enInstall.text).toMatch(/home screen|install/i);
	expect(enInstall.buttons.some((b) => /\bnot now\b/i.test(b))).toBe(true);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const esAsk = await snapshotCard("default");
	const esInstall = await snapshotCard("needs-install");

	expect(esAsk.buttons.some((b) => /^\s*activar\s*$/i.test(b))).toBe(true);
	expect(esAsk.buttons.some((b) => /^\s*ahora no\s*$/i.test(b))).toBe(true);
	expect(esAsk.text).not.toBe(enAsk.text);
	expect(esAsk.text).not.toMatch(ENGLISH_UI_LEAK);

	expect(esInstall.buttons.some((b) => /^\s*ahora no\s*$/i.test(b))).toBe(true);
	expect(esInstall.buttons.some((b) => /^\s*activar\s*$/i.test(b))).toBe(false);
	expect(esInstall.text).toMatch(/pantalla de inicio|instala/i);
	expect(esInstall.text).not.toBe(enInstall.text);
	expect(esInstall.text).not.toMatch(ENGLISH_UI_LEAK);
});
