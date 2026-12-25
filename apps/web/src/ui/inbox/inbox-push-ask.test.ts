import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./inbox.js";
import "../sharing/invitations-inbox.js";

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
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import {
	CURRENT_CONSENT_VERSION,
	defaultNotificationSettings,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
import type { PlanuInvitationsInbox } from "../sharing/invitations-inbox.js";
import type { PlanuInboxPage } from "./inbox-page.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const VAPID = "MARKER_HU955_INBOX_VAPID";
const CARD_TAG = "planu-push-ask-card";
const TURN_ON_LABEL = /\bturn on\b/i;
const NOT_NOW_LABEL = /\bnot now\b/i;

const USER: SessionUser = {
	uid: "MARKER_HU955_INBOX_UID",
	email: "marker-hu955-inbox@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function makeInvite(id: string, eventTitle: string): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: USER.uid,
		invitedByName: "Ana",
		role: "viewer",
	};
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

function cardButtons(card: Element): HTMLElement[] {
	return [...cardRoot(card).querySelectorAll<HTMLElement>("button, wa-button")];
}

function findButton(card: Element, label: RegExp): HTMLElement | undefined {
	return cardButtons(card).find((btn) =>
		label.test(btn.textContent?.replace(/\s+/g, " ").trim() ?? ""),
	);
}

interface InboxOptions {
	invites?: ReceivedInvite[];
	permission?: NotificationPermissionState;
	requestResult?: NotificationPermissionState;
	settings?: NotificationSettings;
}

async function mountInbox(options: InboxOptions = {}) {
	window.history.pushState({}, "", "/app/inbox");

	let currentPermission: NotificationPermissionState =
		options.permission ?? "default";
	const permission: NotificationPermissionPort & {
		request: ReturnType<typeof vi.fn<NotificationPermissionPort["request"]>>;
	} = {
		state: vi.fn(() => currentPermission),
		request: vi.fn<NotificationPermissionPort["request"]>(async () => {
			currentPermission = options.requestResult ?? "granted";
			return currentPermission;
		}),
	};

	const settings: NotificationSettingsPort & {
		save: ReturnType<typeof vi.fn<NotificationSettingsPort["save"]>>;
	} = {
		load: vi.fn(async () => options.settings ?? defaultNotificationSettings()),
		save: vi.fn<NotificationSettingsPort["save"]>(async () => undefined),
	};

	const push: PushRegistrationPort & {
		register: ReturnType<typeof vi.fn<PushRegistrationPort["register"]>>;
		unregister: ReturnType<typeof vi.fn<PushRegistrationPort["unregister"]>>;
	} = {
		register: vi.fn<PushRegistrationPort["register"]>(async () => undefined),
		unregister: vi.fn<PushRegistrationPort["unregister"]>(
			async () => undefined,
		),
	};

	const invites = options.invites ?? [];
	const sharing = {
		watchReceivedInvites: (
			_uid: string,
			next: (rows: ReceivedInvite[]) => void,
		) => {
			next(invites);
			return () => {};
		},
		acceptInvite: vi.fn(async () => undefined),
		declineInvite: vi.fn(async () => undefined),
	} as unknown as SharingPort;

	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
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

	const page = document.createElement("planu-inbox-page") as PlanuInboxPage;
	host.append(page);
	await page.updateComplete;
	const list = page.querySelector(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	await list.updateComplete;
	await page.updateComplete;

	return { host, page, permission, settings, push };
}

async function waitForCard(page: PlanuInboxPage): Promise<LitElement> {
	let found: LitElement | null = null;
	await vi.waitFor(() => {
		const card = page.querySelector<LitElement>(CARD_TAG);
		if (!card || visibleText(cardRoot(card)) === "") {
			throw new Error("push ask card not rendered in inbox yet");
		}
		found = card;
	});
	if (!found) throw new Error("push ask card missing");
	await (found as LitElement).updateComplete;
	return found;
}

async function waitForCardHidden(card: LitElement): Promise<void> {
	await vi.waitFor(() => {
		if (visibleText(cardRoot(card)) !== "" || cardButtons(card).length > 0) {
			throw new Error("push ask card is still visible");
		}
	});
	await card.updateComplete;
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

test.each([
	["with pending invitations", [makeInvite("MARKER_HU955_INV_1", "Cena")]],
	["when empty", []],
] as const)(
	"inbox shows the push ask card %s without prompting on load and passes axe",
	async (_label, invites) => {
		const { host, page, permission, settings, push } = await mountInbox({
			invites: [...invites],
		});
		const card = await waitForCard(page);

		expect(visibleText(cardRoot(card))).toMatch(/invit/i);
		expect(findButton(card, TURN_ON_LABEL)).toBeDefined();
		expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
		expect(permission.request).not.toHaveBeenCalled();
		expect(settings.save).not.toHaveBeenCalled();
		expect(push.register).not.toHaveBeenCalled();

		const { violations } = await axe.run(host, {
			runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
		});
		expect(violations.map(({ id }) => id)).toEqual([]);
	},
);

test("turning on invitation notifications from the inbox saves consent, registers push, hides the card and restores focus to the inbox heading", async () => {
	const { page, permission, settings, push } = await mountInbox({
		permission: "default",
		requestResult: "granted",
	});
	const card = await waitForCard(page);
	const heading = page.querySelector("h2");
	const turnOn = findButton(card, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();

	heading?.blur();
	turnOn?.focus();
	expect(document.activeElement).not.toBe(heading);

	turnOn?.click();
	expect(permission.request).toHaveBeenCalledTimes(1);

	await waitForCardHidden(card);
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
	expect(document.activeElement).toBe(heading);
});

test("clicking Not now in the inbox hides the card, restores focus to the inbox heading and does not show it again on this device", async () => {
	const first = await mountInbox();
	const card = await waitForCard(first.page);
	const heading = first.page.querySelector("h2");
	const notNow = findButton(card, NOT_NOW_LABEL);
	expect(notNow).toBeDefined();

	heading?.blur();
	notNow?.focus();
	expect(document.activeElement).not.toBe(heading);

	notNow?.click();
	await waitForCardHidden(card);
	expect(document.activeElement).toBe(heading);
	expect(first.permission.request).not.toHaveBeenCalled();
	first.host.remove();

	const second = await mountInbox();
	await settle();
	await second.page.updateComplete;
	const secondCard = second.page.querySelector(CARD_TAG);
	expect(secondCard ? visibleText(cardRoot(secondCard)) : "").toBe("");
	expect(secondCard ? cardButtons(secondCard) : []).toHaveLength(0);
});

test("when Turn on in the inbox resolves to denied, the card disappears and focus returns to the inbox heading", async () => {
	const { page, permission } = await mountInbox({
		permission: "default",
		requestResult: "denied",
	});
	const card = await waitForCard(page);
	const heading = page.querySelector("h2");
	const turnOn = findButton(card, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();

	heading?.blur();
	turnOn?.focus();
	expect(document.activeElement).not.toBe(heading);

	turnOn?.click();
	expect(permission.request).toHaveBeenCalledTimes(1);

	await waitForCardHidden(card);
	expect(document.activeElement).toBe(heading);
});

test("on iPhone without the app installed, the inbox card offers installing instead of asking for permission", async () => {
	const { page, permission } = await mountInbox({
		permission: "needs-install",
		requestResult: "needs-install",
	});
	const card = await waitForCard(page);

	expect(visibleText(cardRoot(card))).toMatch(/home screen|install/i);
	expect(findButton(card, TURN_ON_LABEL)).toBeUndefined();
	expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
	expect(permission.request).not.toHaveBeenCalled();
});

test.each([
	[
		"unsupported",
		{
			permission: "unsupported" as const,
			settings: defaultNotificationSettings(),
		},
	],
	[
		"denied",
		{ permission: "denied" as const, settings: defaultNotificationSettings() },
	],
	[
		"already enabled",
		{
			permission: "granted" as const,
			settings: {
				...defaultNotificationSettings(),
				invitations: true,
				consentVersion: CURRENT_CONSENT_VERSION,
			},
		},
	],
] as const)(
	"inbox hides the push ask card when %s",
	async (_label, options) => {
		const { page } = await mountInbox(options);
		await settle();
		await page.updateComplete;

		const card = page.querySelector(CARD_TAG);
		expect(customElements.get(CARD_TAG)).toBeDefined();
		expect(card ? visibleText(cardRoot(card)) : "").toBe("");
		expect(card ? cardButtons(card) : []).toHaveLength(0);
	},
);
