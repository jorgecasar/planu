import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./share-dialog.js";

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
	type DirectoryEntry,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import {
	CURRENT_CONSENT_VERSION,
	defaultNotificationSettings,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
import type { PlanuShareDialog } from "./share-dialog.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const VAPID = "MARKER_HU956_SHARE_VAPID";
const CARD_TAG = "planu-push-ask-card";
const TURN_ON_LABEL = /\bturn on\b/i;
const NOT_NOW_LABEL = /\bnot now\b/i;
const SENT = "Invitation sent. They join once they accept it.";

const OWNER: SessionUser = {
	uid: "MARKER_HU956_OWNER_UID",
	email: "marker-hu956-owner@example.invalid",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const EVENT = {
	id: "MARKER_HU956_EVENT_1",
	title: "Concert",
	userId: OWNER.uid,
	memberIds: [OWNER.uid],
	roles: {},
	allDay: true,
	tags: [],
} as unknown as StoredEvent;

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

function findCard(dialog: Element): LitElement | null {
	return (
		dialog.shadowRoot?.querySelector<LitElement>(CARD_TAG) ??
		dialog.querySelector<LitElement>(CARD_TAG)
	);
}

function visibleCard(dialog: Element): LitElement | null {
	const card = findCard(dialog);
	return card && visibleText(cardRoot(card)) !== "" ? card : null;
}

function isCardHidden(card: LitElement): boolean {
	return visibleText(cardRoot(card)) === "" && cardButtons(card).length === 0;
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
	return (
		a.left < b.right - 1 &&
		a.right > b.left + 1 &&
		a.top < b.bottom - 1 &&
		a.bottom > b.top + 1
	);
}

interface MountOptions {
	event?: StoredEvent;
	findUser?: () => Promise<DirectoryEntry | null>;
	offerInviteByEmail?: () => Promise<void>;
	inviteToEvent?: () => Promise<void>;
	permission?: NotificationPermissionState;
	requestResult?: NotificationPermissionState;
	settings?: NotificationSettings;
	loadSettings?: NotificationSettingsPort["load"];
	loadPermission?: () => Promise<NotificationPermissionPort>;
}

async function mountShareDialog(options: MountOptions = {}) {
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
	const loadPermission =
		options.loadPermission ?? vi.fn(async () => permission);

	const settings: NotificationSettingsPort & {
		save: ReturnType<typeof vi.fn<NotificationSettingsPort["save"]>>;
	} = {
		load:
			options.loadSettings ??
			vi.fn(async () => options.settings ?? defaultNotificationSettings()),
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

	const sharing = {
		findUserByEmail: vi.fn(options.findUser ?? (async () => null)),
		findProfiles: vi.fn(async () => new Map()),
		listPendingInvites: vi.fn(async () => []),
		listEmailOffers: vi.fn(async () => []),
		revokeEmailOffer: vi.fn(async () => undefined),
		revokeInvite: vi.fn(async () => undefined),
		inviteToEvent: vi.fn(options.inviteToEvent ?? (async () => undefined)),
		offerInviteByEmail: vi.fn(
			options.offerInviteByEmail ?? (async () => undefined),
		),
		updateEventMembership: vi.fn(async () => undefined),
		restoreAccessOffer: vi.fn(async () => undefined),
	};

	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: OWNER });
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: sharing as unknown as SharingPort,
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
		initialValue: push,
	});
	document.body.append(host);

	const el = document.createElement("planu-share-dialog") as PlanuShareDialog;
	el.event = options.event ?? EVENT;
	el.open = true;
	host.append(el);
	await vi.waitFor(() => {
		expect(sharing.listPendingInvites).toHaveBeenCalled();
	});
	await el.updateComplete;

	return { host, el, sharing, permission, settings, push };
}

async function submitInvite(
	el: PlanuShareDialog,
	email: string,
): Promise<boolean> {
	const input = el.shadowRoot?.querySelector<
		HTMLInputElement & { updateComplete: Promise<unknown> }
	>("[name=email]");
	if (!input) return false;
	input.value = email;
	await input.updateComplete;
	el.shadowRoot?.querySelector("form")?.requestSubmit();
	return true;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => {
	localStorage.clear();
	(import.meta.env as Record<string, string>)["VITE_FIREBASE_VAPID_KEY"] =
		VAPID;
});

afterEach(() => {
	document.body.replaceChildren();
	localStorage.clear();
	vi.restoreAllMocks();
});

test("does not show the push ask card just by opening the share dialog", async () => {
	const { el, permission, settings, push } = await mountShareDialog();
	await settle();
	await el.updateComplete;

	const card = findCard(el);
	expect(card ? visibleText(cardRoot(card)) : "").toBe("");
	expect(card ? cardButtons(card) : []).toHaveLength(0);
	expect(permission.request).not.toHaveBeenCalled();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();
});

test("offers turning on notifications with the push ask card after inviting an existing user without prompting and passes axe", async () => {
	const { el, sharing, permission, settings, push } = await mountShareDialog({
		findUser: async () => ({
			uid: "MARKER_HU956_GUEST_UID",
			displayName: "Bea",
			photoURL: "",
		}),
	});

	expect(await submitInvite(el, "marker-hu956-bea@example.invalid")).toBe(true);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	const callout = el.shadowRoot?.querySelector("wa-callout[variant=success]");
	expect(callout?.textContent?.trim()).toBe(SENT);
	expect(sharing.inviteToEvent).toHaveBeenCalledTimes(1);

	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	expect(customElements.get(CARD_TAG)).toBeDefined();
	expect(visibleText(cardRoot(card))).toMatch(/invit/i);
	expect(findButton(card, TURN_ON_LABEL)).toBeDefined();
	expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
	expect(permission.request).not.toHaveBeenCalled();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();

	const { violations } = await axe.run(card, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("offers turning on notifications with the push ask card after offering an invite by email", async () => {
	const { el, sharing, permission } = await mountShareDialog({
		findUser: async () => null,
	});

	expect(await submitInvite(el, "marker-hu956-new@example.invalid")).toBe(true);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	const callout = el.shadowRoot?.querySelector("wa-callout[variant=success]");
	expect(callout?.textContent?.trim()).toBe(SENT);
	expect(sharing.offerInviteByEmail).toHaveBeenCalledTimes(1);

	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	expect(customElements.get(CARD_TAG)).toBeDefined();
	expect(findButton(card, TURN_ON_LABEL)).toBeDefined();
	expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
	expect(permission.request).not.toHaveBeenCalled();
});

test("clicking Turn on after sharing asks permission synchronously, saves consent preserving other settings, registers push and hides the card", async () => {
	const initial: NotificationSettings = {
		...defaultNotificationSettings(),
		expiring: true,
		expiringLeadMin: 180,
		startingLeadMin: 4320,
	};
	const { el, permission, settings, push } = await mountShareDialog({
		settings: initial,
		permission: "default",
		requestResult: "granted",
	});

	expect(await submitInvite(el, "marker-hu956-guest@example.invalid")).toBe(
		true,
	);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	const turnOn = findButton(card, TURN_ON_LABEL);
	expect(turnOn).toBeDefined();
	turnOn?.click();

	// Synchronous: Safari drops the user gesture after an await.
	expect(permission.request).toHaveBeenCalledTimes(1);

	await vi.waitFor(() => {
		expect(isCardHidden(card)).toBe(true);
	});
	await card.updateComplete;
	await vi.waitFor(() => {
		expect(push.register).toHaveBeenCalledTimes(1);
	});
	expect(settings.save).toHaveBeenCalledExactlyOnceWith(OWNER.uid, {
		...initial,
		invitations: true,
		consentVersion: CURRENT_CONSENT_VERSION,
	});
	expect(push.register).toHaveBeenCalledExactlyOnceWith(OWNER.uid, VAPID);
});

test.each<readonly [string, MountOptions, string]>([
	[
		"invite write rejects",
		{
			offerInviteByEmail: async () => {
				throw new Error("denied");
			},
		},
		"marker-hu956-fail@example.invalid",
	],
	[
		"directory lookup rejects",
		{
			findUser: async () => {
				throw new Error("offline");
			},
		},
		"marker-hu956-offline@example.invalid",
	],
	[
		"owner invites self",
		{
			findUser: async () => ({
				uid: OWNER.uid,
				displayName: "Ana",
				photoURL: "",
			}),
		},
		OWNER.email ?? "marker-hu956-owner@example.invalid",
	],
	[
		"person is already a member",
		{
			event: {
				...EVENT,
				memberIds: [OWNER.uid, "MARKER_HU956_MEMBER_UID"],
			},
			findUser: async () => ({
				uid: "MARKER_HU956_MEMBER_UID",
				displayName: "Bea",
				photoURL: "",
			}),
		},
		"marker-hu956-member@example.invalid",
	],
])(
	"does not show the push ask card when %s",
	async (_label, options, email) => {
		vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
		const { el } = await mountShareDialog(options);
		expect(await submitInvite(el, email)).toBe(true);
		await vi.waitFor(() => {
			expect(
				el.shadowRoot?.querySelector("wa-callout[variant=danger]"),
			).not.toBeNull();
		});
		await settle();
		await el.updateComplete;

		const card = findCard(el);
		expect(card ? visibleText(cardRoot(card)) : "").toBe("");
		expect(card ? cardButtons(card) : []).toHaveLength(0);
	},
);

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
] as const)(
	"after sharing, hides the push ask card when %s",
	async (_label, options) => {
		const { el } = await mountShareDialog(options);
		expect(await submitInvite(el, "marker-hu956-guest@example.invalid")).toBe(
			true,
		);
		await vi.waitFor(() => {
			expect(
				el.shadowRoot?.querySelector("wa-callout[variant=success]"),
			).not.toBeNull();
		});
		await settle();
		await el.updateComplete;

		const card = findCard(el);
		expect(card ? visibleText(cardRoot(card)) : "").toBe("");
		expect(card ? cardButtons(card) : []).toHaveLength(0);
	},
);

test("after sharing on iPhone without the app installed (needs-install), offers installing instead of asking for permission", async () => {
	const { el, permission } = await mountShareDialog({
		permission: "needs-install",
		requestResult: "needs-install",
	});

	expect(await submitInvite(el, "marker-hu956-ios@example.invalid")).toBe(true);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	expect(visibleText(cardRoot(card))).toMatch(/home screen|install/i);
	expect(findButton(card, TURN_ON_LABEL)).toBeUndefined();
	expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
	expect(permission.request).not.toHaveBeenCalled();
});

test("Not now after sharing hides the card everywhere on this device until storage is cleared", async () => {
	const first = await mountShareDialog();
	expect(
		await submitInvite(first.el, "marker-hu956-first@example.invalid"),
	).toBe(true);
	await vi.waitFor(() => {
		expect(
			first.el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(visibleCard(first.el)).not.toBeNull();
	});
	const card = visibleCard(first.el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	const notNow = findButton(card, NOT_NOW_LABEL);
	expect(notNow).toBeDefined();
	notNow?.click();
	await vi.waitFor(() => {
		expect(isCardHidden(card)).toBe(true);
	});
	await card.updateComplete;
	expect(first.permission.request).not.toHaveBeenCalled();
	first.host.remove();

	// Second share dialog stays silent.
	const second = await mountShareDialog({
		event: { ...EVENT, id: "MARKER_HU956_EVENT_2" },
	});
	expect(
		await submitInvite(second.el, "marker-hu956-second@example.invalid"),
	).toBe(true);
	await vi.waitFor(() => {
		expect(
			second.el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await settle();
	await second.el.updateComplete;
	const secondCard = findCard(second.el);
	expect(secondCard ? visibleText(cardRoot(secondCard)) : "").toBe("");
	expect(secondCard ? cardButtons(secondCard) : []).toHaveLength(0);

	// Standalone push ask card (Avisos 1/3) also stays silent.
	const standalone = document.createElement(CARD_TAG) as LitElement;
	second.host.append(standalone);
	await settle();
	await standalone.updateComplete;
	expect(visibleText(cardRoot(standalone))).toBe("");
	expect(cardButtons(standalone)).toHaveLength(0);
	second.host.remove();

	// Fresh device storage offers it again.
	localStorage.clear();
	const third = await mountShareDialog({
		event: { ...EVENT, id: "MARKER_HU956_EVENT_3" },
	});
	expect(
		await submitInvite(third.el, "marker-hu956-third@example.invalid"),
	).toBe(true);
	await vi.waitFor(() => {
		expect(
			third.el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(visibleCard(third.el)).not.toBeNull();
	});
	const thirdCard = visibleCard(third.el);
	expect(thirdCard).not.toBeNull();
	if (!thirdCard) return;
	await thirdCard.updateComplete;
	expect(findButton(thirdCard, TURN_ON_LABEL)).toBeDefined();
});

test("does not delay the invitation confirmation or handoff actions when notification checks never resolve", async () => {
	const { el } = await mountShareDialog({
		loadSettings: () => new Promise<NotificationSettings>(() => {}),
		loadPermission: () => new Promise<NotificationPermissionPort>(() => {}),
	});

	expect(await submitInvite(el, "marker-hu956-slow@example.invalid")).toBe(
		true,
	);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	const callout = el.shadowRoot?.querySelector("wa-callout[variant=success]");
	expect(callout?.textContent?.trim()).toBe(SENT);
	expect(el.shadowRoot?.querySelector("[data-action=email]")).toBeNull();
	expect(el.shadowRoot?.querySelectorAll(".actions wa-button")).toHaveLength(1);
	expect(
		el.shadowRoot?.querySelector("[data-action=share], [data-action=copy]"),
	).not.toBeNull();
	expect(
		el.shadowRoot
			?.querySelector("wa-button[type=submit]")
			?.hasAttribute("disabled"),
	).toBe(false);
});

test("the push ask card does not cover the confirmation or handoff actions after sharing", async () => {
	const { el } = await mountShareDialog();
	expect(await submitInvite(el, "marker-hu956-layout@example.invalid")).toBe(
		true,
	);
	await vi.waitFor(() => {
		expect(
			el.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	const callout = el.shadowRoot?.querySelector("wa-callout[variant=success]");
	expect(callout).not.toBeNull();
	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	expect(
		card.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]'),
	).toBeNull();

	expect(el.shadowRoot?.querySelector("[data-action=email]")).toBeNull();
	const handoffBtns =
		el.shadowRoot?.querySelectorAll<HTMLElement>(".actions wa-button") ?? [];
	expect(handoffBtns).toHaveLength(1);
	const actionBtn = el.shadowRoot?.querySelector<HTMLElement>(
		"[data-action=share], [data-action=copy]",
	);
	expect(actionBtn).not.toBeNull();

	const cardRect = card.getBoundingClientRect();
	expect(cardRect.width).toBeGreaterThan(0);
	expect(cardRect.height).toBeGreaterThan(0);

	for (const target of [callout, actionBtn]) {
		const rect = target?.getBoundingClientRect();
		expect(rect).toBeDefined();
		if (rect) {
			expect(rectsOverlap(cardRect, rect)).toBe(false);
		}
	}

	if (actionBtn) {
		const rect = actionBtn.getBoundingClientRect();
		const hit = el.shadowRoot?.elementFromPoint(
			rect.left + rect.width / 2,
			rect.top + rect.height / 2,
		);
		expect(hit ? card.contains(hit) : false).toBe(false);
	}
});
