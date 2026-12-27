import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import type { LitElement } from "lit";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
import {
	CURRENT_CONSENT_VERSION,
	defaultNotificationSettings,
	type NotificationSettings,
} from "../../domain/notification-settings.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const VAPID = "MARKER_HU955_VAPID";
const CARD_MODULE = "./push-ask-card.js";
const CARD_TAG = "planu-push-ask-card";

const USER: SessionUser = {
	uid: "MARKER_HU955_UID",
	email: "marker-hu955@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const TURN_ON_LABEL = /\bturn on\b/i;
const NOT_NOW_LABEL = /\bnot now\b/i;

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

function buttons(el: Element): HTMLElement[] {
	return [...cardRoot(el).querySelectorAll<HTMLElement>("button, wa-button")];
}

function findButton(el: Element, label: RegExp): HTMLElement | undefined {
	return buttons(el).find((btn) =>
		label.test(btn.textContent?.replace(/\s+/g, " ").trim() ?? ""),
	);
}

interface MountOptions {
	user?: SessionUser | null | undefined;
	permission?: NotificationPermissionState;
	requestResult?: NotificationPermissionState;
	settings?: NotificationSettings;
	save?: NotificationSettingsPort["save"];
	load?: NotificationSettingsPort["load"];
}

function fakePermission(
	initial: NotificationPermissionState,
	next: NotificationPermissionState = "granted",
) {
	let current = initial;
	const state = vi.fn(() => current);
	const request = vi.fn(async () => {
		current = next;
		return current;
	});
	const port: NotificationPermissionPort = { state, request };
	return { port, state, request };
}

function fakePush() {
	const events: Array<"register" | "unregister"> = [];
	let registered = false;
	const register = vi.fn<PushRegistrationPort["register"]>(async () => {
		events.push("register");
		registered = true;
	});
	const unregister = vi.fn<PushRegistrationPort["unregister"]>(async () => {
		events.push("unregister");
		registered = false;
	});
	return {
		port: { register, unregister } satisfies PushRegistrationPort,
		register,
		unregister,
		events,
		isRegistered: () => registered,
	};
}

async function mountCard(options: MountOptions = {}) {
	const permission = fakePermission(
		options.permission ?? "default",
		options.requestResult ?? "granted",
	);
	const loadPermission = vi.fn(async () => permission.port);
	const settings: NotificationSettingsPort = {
		load:
			options.load ??
			vi.fn(async () => options.settings ?? defaultNotificationSettings()),
		save: options.save ?? vi.fn(async () => undefined),
	};
	const push = fakePush();

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: "user" in options ? options.user : USER,
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: settings,
	});
	new ContextProvider(host, {
		context: notificationPermissionContext,
		initialValue: loadPermission,
	});
	new ContextProvider(host, {
		context: pushRegistrationContext,
		initialValue: push.port,
	});
	document.body.append(host);

	const el = document.createElement(CARD_TAG) as LitElement;
	const onClose = vi.fn();
	el.addEventListener("planu-push-ask-close", onClose);
	host.append(el);
	await el.updateComplete;

	return { host, el, permission, loadPermission, settings, push, onClose };
}

async function waitForVisible(el: LitElement): Promise<void> {
	await vi.waitFor(() => {
		if (visibleText(cardRoot(el)) === "") {
			throw new Error("push ask card is still empty");
		}
	});
	await el.updateComplete;
}

async function waitForHidden(el: LitElement): Promise<void> {
	await vi.waitFor(() => {
		if (visibleText(cardRoot(el)) !== "" || buttons(el).length > 0) {
			throw new Error("push ask card is still visible");
		}
	});
	await el.updateComplete;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
	localStorage.clear();
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] =
		VAPID;
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
});

test("offers turning on invitation notifications with Turn on and Not now buttons, never prompts on load, and is accessible", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const { host, el, permission, settings, push, onClose } = await mountCard();
	await waitForVisible(el);

	expect(visibleText(cardRoot(el))).toMatch(/invit/i);
	expect(findButton(el, TURN_ON_LABEL)).toBeDefined();
	expect(findButton(el, NOT_NOW_LABEL)).toBeDefined();
	expect(permission.request).not.toHaveBeenCalled();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();
	expect(onClose).not.toHaveBeenCalled();

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("clicking Turn on asks permission synchronously, saves consent and invitations preserving other settings, registers push, hides the card and fires planu-push-ask-close", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const initial: NotificationSettings = {
		...defaultNotificationSettings(),
		expiring: true,
		expiringLeadMin: 180,
		startingLeadMin: 4320,
	};
	const { el, permission, settings, push, onClose } = await mountCard({
		settings: initial,
		permission: "default",
		requestResult: "granted",
	});
	await waitForVisible(el);

	const turnOn = findButton(el, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();
	turnOn?.click();

	// Synchronous: Safari drops the user gesture after an await.
	expect(permission.request).toHaveBeenCalledTimes(1);

	await waitForHidden(el);
	await vi.waitFor(() => {
		expect(push.register).toHaveBeenCalledTimes(1);
	});

	expect(settings.save).toHaveBeenCalledExactlyOnceWith(USER.uid, {
		...initial,
		invitations: true,
		consentVersion: CURRENT_CONSENT_VERSION,
	});
	expect(push.register).toHaveBeenCalledExactlyOnceWith(USER.uid, VAPID);
	expect(push.unregister).not.toHaveBeenCalled();
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("when the browser permission prompt is dismissed without deciding (default), the card stays visible and saves nothing", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const { el, permission, settings, push, onClose } = await mountCard({
		permission: "default",
		requestResult: "default",
	});
	await waitForVisible(el);

	findButton(el, TURN_ON_LABEL)?.click();
	expect(permission.request).toHaveBeenCalledTimes(1);

	await settle();
	await el.updateComplete;

	expect(findButton(el, TURN_ON_LABEL)).toBeDefined();
	expect(findButton(el, NOT_NOW_LABEL)).toBeDefined();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();
	expect(onClose).not.toHaveBeenCalled();
});

test.each(["denied", "unsupported"] as const)(
	"when Turn on permission request resolves to %s, the card disappears and fires planu-push-ask-close once",
	async (outcome) => {
		const defined = await loadCard();
		expect(defined).toBe(true);
		if (!defined) return;

		const { el, permission, settings, push, onClose } = await mountCard({
			permission: "default",
			requestResult: outcome,
		});
		await waitForVisible(el);

		const turnOn = findButton(el, TURN_ON_LABEL);
		expect(turnOn).toBeDefined();
		turnOn?.click();
		expect(permission.request).toHaveBeenCalledTimes(1);

		await waitForHidden(el);

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(settings.save).not.toHaveBeenCalled();
		expect(push.register).not.toHaveBeenCalled();
	},
);

test.each(["default", "granted"] as const)(
	"consent rollback (initial permission %s): when invitations is true without any consent and save rejects, the device ends up not registered",
	async (initialPermission) => {
		const defined = await loadCard();
		expect(defined).toBe(true);
		if (!defined) return;

		const error = new Error("permission-denied");
		const reportErrorSpy = vi
			.spyOn(globalThis, "reportError")
			.mockImplementation(() => {});
		try {
			const outdated: NotificationSettings = {
				...defaultNotificationSettings(),
				invitations: true,
				consentVersion: 0,
			};
			const save = vi.fn(async () => {
				await Promise.resolve();
				throw error;
			});
			const { el, settings, push, onClose } = await mountCard({
				permission: initialPermission,
				requestResult: "granted",
				settings: outdated,
				save,
			});
			await waitForVisible(el);

			const turnOn = findButton(el, TURN_ON_LABEL);
			expect(turnOn).toBeDefined();
			turnOn?.click();

			await vi.waitFor(() => {
				expect(settings.save).toHaveBeenCalledTimes(1);
			});
			await settle();
			await el.updateComplete;

			expect(settings.save).toHaveBeenCalledWith(
				USER.uid,
				expect.objectContaining({
					invitations: true,
					consentVersion: CURRENT_CONSENT_VERSION,
				}),
			);
			expect(reportErrorSpy).toHaveBeenCalledWith(error);
			expect(push.isRegistered()).toBe(false);
			if (push.events.length > 0) {
				expect(push.events.at(-1)).toBe("unregister");
				expect(push.unregister).toHaveBeenLastCalledWith(USER.uid);
			}
			expect(onClose).not.toHaveBeenCalled();
		} finally {
			reportErrorSpy.mockRestore();
		}
	},
);

test("when first-time activation save rejects, the device does not remain registered and the card does not close", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const error = new Error("offline");
	const reportErrorSpy = vi
		.spyOn(globalThis, "reportError")
		.mockImplementation(() => {});
	try {
		const save = vi.fn(async () => {
			await Promise.resolve();
			throw error;
		});
		const { el, settings, push, onClose } = await mountCard({
			permission: "default",
			requestResult: "granted",
			save,
		});
		await waitForVisible(el);

		findButton(el, TURN_ON_LABEL)?.click();

		await vi.waitFor(() => {
			expect(settings.save).toHaveBeenCalledTimes(1);
		});
		await settle();
		await el.updateComplete;

		expect(reportErrorSpy).toHaveBeenCalledWith(error);
		expect(push.isRegistered()).toBe(false);
		if (push.events.length > 0) {
			expect(push.events.at(-1)).toBe("unregister");
			expect(push.unregister).toHaveBeenLastCalledWith(USER.uid);
		}
		expect(onClose).not.toHaveBeenCalled();
	} finally {
		reportErrorSpy.mockRestore();
	}
});

test("re-consent happy path: when invitations is true with outdated consentVersion, Turn on records current consent and registers push", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const outdated: NotificationSettings = {
		...defaultNotificationSettings(),
		invitations: true,
		consentVersion: CURRENT_CONSENT_VERSION - 1,
	};
	const { el, settings, push, onClose } = await mountCard({
		permission: "default",
		requestResult: "granted",
		settings: outdated,
	});
	await waitForVisible(el);

	findButton(el, TURN_ON_LABEL)?.click();

	await waitForHidden(el);
	await vi.waitFor(() => {
		expect(push.register).toHaveBeenCalledTimes(1);
	});

	expect(settings.save).toHaveBeenCalledWith(
		USER.uid,
		expect.objectContaining({
			invitations: true,
			consentVersion: CURRENT_CONSENT_VERSION,
		}),
	);
	expect(push.register).toHaveBeenCalledExactlyOnceWith(USER.uid, VAPID);
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("a version 1 consent is asked again, and Turn on records version 2", async () => {
	await loadCard();
	const { el, settings } = await mountCard({
		permission: "granted",
		settings: {
			...defaultNotificationSettings(),
			invitations: true,
			consentVersion: 1,
		},
	});
	await settle();
	await el.updateComplete;

	findButton(el, TURN_ON_LABEL)?.click();
	await settle();

	expect(settings.save).toHaveBeenCalledExactlyOnceWith(
		USER.uid,
		expect.objectContaining({ invitations: true, consentVersion: 2 }),
	);
});

test("shows on a new device when invitations are already enabled on the account but browser permission is still default", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const enabledElsewhere: NotificationSettings = {
		...defaultNotificationSettings(),
		invitations: true,
		consentVersion: CURRENT_CONSENT_VERSION,
	};
	const { el, permission, push, onClose } = await mountCard({
		permission: "default",
		requestResult: "granted",
		settings: enabledElsewhere,
	});
	await waitForVisible(el);

	const turnOn = findButton(el, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();
	turnOn?.click();
	expect(permission.request).toHaveBeenCalledTimes(1);

	await waitForHidden(el);
	await vi.waitFor(() => {
		expect(push.register).toHaveBeenCalledTimes(1);
	});

	expect(push.register).toHaveBeenCalledExactlyOnceWith(USER.uid, VAPID);
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("shows when browser permission is already granted but invitation notifications are off, and turning on saves and registers push", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const { el, settings, push, onClose } = await mountCard({
		permission: "granted",
		requestResult: "granted",
		settings: defaultNotificationSettings(),
	});
	await waitForVisible(el);

	const turnOn = findButton(el, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();
	turnOn?.click();

	await waitForHidden(el);
	await vi.waitFor(() => {
		expect(push.register).toHaveBeenCalledTimes(1);
	});

	expect(settings.save).toHaveBeenCalledWith(
		USER.uid,
		expect.objectContaining({
			invitations: true,
			consentVersion: CURRENT_CONSENT_VERSION,
		}),
	);
	expect(push.register).toHaveBeenCalledExactlyOnceWith(USER.uid, VAPID);
	expect(onClose).toHaveBeenCalledTimes(1);
});

test.each([
	[
		"unsupported device",
		{
			permission: "unsupported" as const,
			settings: defaultNotificationSettings(),
		},
	],
	[
		"denied permission",
		{ permission: "denied" as const, settings: defaultNotificationSettings() },
	],
	[
		"already enabled with current consent",
		{
			permission: "granted" as const,
			settings: {
				...defaultNotificationSettings(),
				invitations: true,
				consentVersion: CURRENT_CONSENT_VERSION,
			},
		},
	],
] as const)("does not render when %s", async (_label, options) => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const { el, permission, settings, push, onClose } = await mountCard(options);
	await settle();
	await el.updateComplete;

	expect(visibleText(cardRoot(el))).toBe("");
	expect(buttons(el)).toHaveLength(0);
	expect(permission.request).not.toHaveBeenCalled();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();
	expect(onClose).not.toHaveBeenCalled();
});

test("does not render when signed out", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const { el, permission, settings, onClose } = await mountCard({ user: null });
	await settle();
	await el.updateComplete;

	expect(visibleText(cardRoot(el))).toBe("");
	expect(buttons(el)).toHaveLength(0);
	expect(settings.load).not.toHaveBeenCalled();
	expect(permission.request).not.toHaveBeenCalled();
	expect(onClose).not.toHaveBeenCalled();
});

test("Not now hides the card, fires planu-push-ask-close once, and does not come back on this device", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const first = await mountCard();
	await waitForVisible(first.el);

	const notNow = findButton(first.el, NOT_NOW_LABEL);
	expect(notNow).toBeDefined();
	notNow?.click();

	await waitForHidden(first.el);
	expect(first.onClose).toHaveBeenCalledTimes(1);
	expect(first.permission.request).not.toHaveBeenCalled();
	expect(first.settings.save).not.toHaveBeenCalled();
	expect(first.push.register).not.toHaveBeenCalled();
	first.host.remove();

	// Re-mounting on the same device keeps the card hidden.
	const second = await mountCard();
	await settle();
	await second.el.updateComplete;
	expect(visibleText(cardRoot(second.el))).toBe("");
	expect(buttons(second.el)).toHaveLength(0);
	expect(second.onClose).not.toHaveBeenCalled();
	second.host.remove();

	// Fresh device storage shows the card again.
	localStorage.clear();
	const third = await mountCard();
	await waitForVisible(third.el);
	expect(findButton(third.el, TURN_ON_LABEL)).toBeDefined();
});

test("on iPhone without the app installed (needs-install), offers installing instead of asking for permission and can be dismissed permanently", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const first = await mountCard({
		permission: "needs-install",
		requestResult: "needs-install",
	});
	await waitForVisible(first.el);

	const copy = visibleText(cardRoot(first.el));
	expect(copy).toMatch(/home screen|install/i);
	expect(findButton(first.el, TURN_ON_LABEL)).toBeUndefined();
	const notNow = findButton(first.el, NOT_NOW_LABEL);
	expect(notNow).toBeDefined();
	expect(first.permission.request).not.toHaveBeenCalled();
	expect(first.settings.save).not.toHaveBeenCalled();
	expect(first.push.register).not.toHaveBeenCalled();

	const { violations } = await axe.run(first.host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);

	notNow?.click();
	await waitForHidden(first.el);
	expect(first.onClose).toHaveBeenCalledTimes(1);
	first.host.remove();

	const second = await mountCard({
		permission: "needs-install",
		requestResult: "needs-install",
	});
	await settle();
	await second.el.updateComplete;
	expect(visibleText(cardRoot(second.el))).toBe("");
	expect(buttons(second.el)).toHaveLength(0);
});

test("when saving invitations fails while another consented notice is active, the device token is kept", async () => {
	const defined = await loadCard();
	expect(defined).toBe(true);
	if (!defined) return;

	const error = new Error("offline");
	const reportErrorSpy = vi
		.spyOn(globalThis, "reportError")
		.mockImplementation(() => {});
	try {
		const stored: NotificationSettings = {
			...defaultNotificationSettings(),
			expiring: true,
			consentVersion: CURRENT_CONSENT_VERSION,
		};
		const save = vi.fn(async () => {
			await Promise.resolve();
			throw error;
		});
		const { el, settings, push, onClose } = await mountCard({
			permission: "granted",
			requestResult: "granted",
			settings: stored,
			save,
		});
		await waitForVisible(el);

		findButton(el, TURN_ON_LABEL)?.click();

		await vi.waitFor(() => {
			expect(settings.save).toHaveBeenCalledTimes(1);
		});
		await settle();
		await el.updateComplete;

		expect(reportErrorSpy).toHaveBeenCalledWith(error);
		expect(push.unregister).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	} finally {
		reportErrorSpy.mockRestore();
	}
});
