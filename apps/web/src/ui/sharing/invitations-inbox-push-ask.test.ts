import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./invitations-inbox.js";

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
import type { StoredEvent } from "../../domain/event.js";
import {
	CURRENT_CONSENT_VERSION,
	defaultNotificationSettings,
	type NotificationSettings,
} from "../../domain/notification-settings.js";
import type { PlanuInvitationsInbox } from "./invitations-inbox.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const VAPID = "MARKER_HU956_INBOX_VAPID";
const CARD_TAG = "planu-push-ask-card";
const TURN_ON_LABEL = /\bturn on\b/i;
const NOT_NOW_LABEL = /\bnot now\b/i;

const USER: SessionUser = {
	uid: "MARKER_HU956_INVITEE_UID",
	email: "marker-hu956-bea@example.invalid",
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

function findCard(el: Element): LitElement | null {
	return (
		el.shadowRoot?.querySelector<LitElement>(CARD_TAG) ??
		el.querySelector<LitElement>(CARD_TAG)
	);
}

function visibleCard(el: Element): LitElement | null {
	const card = findCard(el);
	return card && visibleText(cardRoot(card)) !== "" ? card : null;
}

function isCardHidden(card: LitElement): boolean {
	return visibleText(cardRoot(card)) === "" && cardButtons(card).length === 0;
}

function findAllVisibleCards(root: ParentNode): LitElement[] {
	const found: LitElement[] = [];
	const walk = (node: ParentNode): void => {
		for (const el of node.querySelectorAll("*")) {
			if (el.tagName.toLowerCase() === CARD_TAG) {
				const card = el as LitElement;
				if (visibleText(cardRoot(card)) !== "") found.push(card);
			}
			if (el.shadowRoot) walk(el.shadowRoot);
		}
	};
	walk(root);
	return found;
}

function inviteButton(
	el: PlanuInvitationsInbox,
	title: string,
	label: string,
): HTMLElement | undefined {
	const item = [...(el.shadowRoot?.querySelectorAll("li") ?? [])].find((li) =>
		li.textContent?.includes(title),
	);
	return [...(item?.querySelectorAll<HTMLElement>("wa-button") ?? [])].find(
		(btn) => btn.textContent?.trim() === label,
	);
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
	invites?: ReceivedInvite[];
	acceptInvite?: SharingPort["acceptInvite"];
	permission?: NotificationPermissionState;
	requestResult?: NotificationPermissionState;
	settings?: NotificationSettings;
	loadSettings?: NotificationSettingsPort["load"];
	loadPermission?: () => Promise<NotificationPermissionPort>;
}

function createServices(options: MountOptions = {}) {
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

	let currentInvites = [...(options.invites ?? [])];
	let pushInvites: (rows: ReceivedInvite[]) => void = () => {};

	const acceptInvite = vi.fn<SharingPort["acceptInvite"]>(
		options.acceptInvite ??
			(async (accepted) => {
				currentInvites = currentInvites.filter((i) => i.id !== accepted.id);
				pushInvites(currentInvites);
			}),
	);
	const declineInvite = vi.fn<SharingPort["declineInvite"]>(async (id) => {
		currentInvites = currentInvites.filter((i) => i.id !== id);
		pushInvites(currentInvites);
	});

	const sharing = {
		watchReceivedInvites: (
			_uid: string,
			next: (rows: ReceivedInvite[]) => void,
		) => {
			pushInvites = next;
			next(currentInvites);
			return () => {};
		},
		acceptInvite,
		declineInvite,
		findUserByEmail: vi.fn(async () => null),
		findProfiles: vi.fn(async () => new Map()),
		listPendingInvites: vi.fn(async () => []),
		listEmailOffers: vi.fn(async () => []),
		revokeEmailOffer: vi.fn(async () => undefined),
		revokeInvite: vi.fn(async () => undefined),
		inviteToEvent: vi.fn(async () => undefined),
		offerInviteByEmail: vi.fn(async () => undefined),
		updateEventMembership: vi.fn(async () => undefined),
		restoreAccessOffer: vi.fn(async () => undefined),
	} as unknown as SharingPort;

	return {
		permission,
		loadPermission,
		settings,
		push,
		sharing,
		acceptInvite,
		declineInvite,
	};
}

function attachProviders(
	host: HTMLElement,
	services: ReturnType<typeof createServices>,
) {
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: services.sharing,
	});
	new ContextProvider(host, {
		context: notificationSettingsContext,
		initialValue: services.settings,
	});
	new ContextProvider(host, {
		context: notificationPermissionContext,
		initialValue: services.loadPermission,
	});
	new ContextProvider(host, {
		context: pushRegistrationContext,
		initialValue: services.push,
	});
}

async function mountInvitations(options: MountOptions = {}) {
	const services = createServices(options);
	const host = document.createElement("div");
	attachProviders(host, services);
	document.body.append(host);

	const el = document.createElement(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	const focusOut = vi.fn();
	el.addEventListener("planu-invites-focus-out", focusOut);
	host.append(el);
	await el.updateComplete;

	return { host, el, focusOut, ...services };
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

test("does not show the push ask card before an invitation is accepted", async () => {
	const { el, permission, settings, push } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
	});
	await settle();
	await el.updateComplete;

	const card = findCard(el);
	expect(card ? visibleText(cardRoot(card)) : "").toBe("");
	expect(card ? cardButtons(card) : []).toHaveLength(0);
	expect(permission.request).not.toHaveBeenCalled();
	expect(settings.save).not.toHaveBeenCalled();
	expect(push.register).not.toHaveBeenCalled();
});

test("does not show the push ask card after declining an invitation", async () => {
	const { el, declineInvite } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
	});

	const decline = inviteButton(el, "Cena", "Decline");
	expect(decline).toBeDefined();
	decline?.click();
	await vi.waitFor(() => {
		expect(declineInvite).toHaveBeenCalledTimes(1);
	});
	await settle();
	await el.updateComplete;

	const card = findCard(el);
	expect(card ? visibleText(cardRoot(card)) : "").toBe("");
	expect(card ? cardButtons(card) : []).toHaveLength(0);
});

test("does not show the push ask card when accepting an invitation fails", async () => {
	vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
	const { el, acceptInvite } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
		acceptInvite: async () => {
			throw new Error("permission-denied");
		},
	});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
	await vi.waitFor(() => {
		expect(acceptInvite).toHaveBeenCalledTimes(1);
	});
	await vi.waitFor(() => {
		expect(el.shadowRoot?.querySelector('[role="alert"]')).not.toBeNull();
	});
	await settle();
	await el.updateComplete;

	const card = findCard(el);
	expect(card ? visibleText(cardRoot(card)) : "").toBe("");
	expect(card ? cardButtons(card) : []).toHaveLength(0);
});

test("offers turning on notifications with the push ask card after accepting an invitation with others remaining, without prompting, and passes axe", async () => {
	const { el, acceptInvite, permission, settings, push } =
		await mountInvitations({
			invites: [
				makeInvite("MARKER_HU956_INV_1", "Cena"),
				makeInvite("MARKER_HU956_INV_2", "Viaje"),
			],
		});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
	await vi.waitFor(() => {
		expect(acceptInvite).toHaveBeenCalledTimes(1);
	});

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

test("still offers turning on notifications after accepting the last pending invitation without stealing focus", async () => {
	const { el, acceptInvite, focusOut } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
	});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
	await vi.waitFor(() => {
		expect(acceptInvite).toHaveBeenCalledTimes(1);
	});
	await vi.waitFor(() => {
		expect(focusOut).toHaveBeenCalledTimes(1);
	});

	await vi.waitFor(() => {
		expect(visibleCard(el)).not.toBeNull();
	});
	const card = visibleCard(el);
	expect(card).not.toBeNull();
	if (!card) return;
	await card.updateComplete;

	expect(findButton(card, TURN_ON_LABEL)).toBeDefined();
	expect(findButton(card, NOT_NOW_LABEL)).toBeDefined();
	const active = el.shadowRoot?.activeElement;
	expect(active ? card.contains(active) : false).toBe(false);
});

test("clicking Turn on after accepting asks permission synchronously, saves consent preserving other settings, registers push and hides the card", async () => {
	const initial: NotificationSettings = {
		...defaultNotificationSettings(),
		expiring: true,
		expiringLeadMin: 180,
		startingLeadMin: 4320,
	};
	const { el, permission, settings, push } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
		settings: initial,
		permission: "default",
		requestResult: "granted",
	});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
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
	expect(settings.save).toHaveBeenCalledExactlyOnceWith(USER.uid, {
		...initial,
		invitations: true,
		consentVersion: CURRENT_CONSENT_VERSION,
	});
	expect(push.register).toHaveBeenCalledExactlyOnceWith(USER.uid, VAPID);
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
	"after accepting, hides the push ask card when %s",
	async (_label, options) => {
		const { el, acceptInvite } = await mountInvitations({
			invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
			...options,
		});

		const accept = inviteButton(el, "Cena", "Accept");
		expect(accept).toBeDefined();
		accept?.click();
		await vi.waitFor(() => {
			expect(acceptInvite).toHaveBeenCalledTimes(1);
		});
		await settle();
		await el.updateComplete;

		const card = findCard(el);
		expect(card ? visibleText(cardRoot(card)) : "").toBe("");
		expect(card ? cardButtons(card) : []).toHaveLength(0);
	},
);

test("after accepting on iPhone without the app installed (needs-install), offers installing instead of asking for permission", async () => {
	const { el, permission } = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
		permission: "needs-install",
		requestResult: "needs-install",
	});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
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

test("Not now after accepting hides the card in invitations and in the share dialog until storage is cleared", async () => {
	const first = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
	});
	const firstAccept = inviteButton(first.el, "Cena", "Accept");
	expect(firstAccept).toBeDefined();
	firstAccept?.click();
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

	// Another accept stays silent.
	const second = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_2", "Viaje")],
	});
	const secondAccept = inviteButton(second.el, "Viaje", "Accept");
	expect(secondAccept).toBeDefined();
	secondAccept?.click();
	await vi.waitFor(() => {
		expect(second.acceptInvite).toHaveBeenCalledTimes(1);
	});
	await settle();
	await second.el.updateComplete;
	const secondCard = findCard(second.el);
	expect(secondCard ? visibleText(cardRoot(secondCard)) : "").toBe("");
	expect(secondCard ? cardButtons(secondCard) : []).toHaveLength(0);
	second.host.remove();

	// Share dialog also respects the same dismissal.
	await import("./share-dialog.js");
	const shareServices = createServices();
	const shareHost = document.createElement("div");
	attachProviders(shareHost, shareServices);
	document.body.append(shareHost);
	const shareDialog = document.createElement(
		"planu-share-dialog",
	) as LitElement & {
		event: StoredEvent;
		open: boolean;
	};
	shareDialog.event = {
		id: "MARKER_HU956_EVENT_SHARED",
		title: "Concert",
		userId: USER.uid,
		memberIds: [USER.uid],
		roles: {},
		allDay: true,
		tags: [],
	} as unknown as StoredEvent;
	shareDialog.open = true;
	shareHost.append(shareDialog);
	await shareDialog.updateComplete;
	await vi.waitFor(() => {
		expect(
			shareDialog.shadowRoot?.querySelector("[name=email]"),
		).not.toBeNull();
	});
	const input = shareDialog.shadowRoot?.querySelector<
		HTMLInputElement & { updateComplete: Promise<unknown> }
	>("[name=email]");
	expect(input).not.toBeNull();
	if (!input) return;
	input.value = "marker-hu956-other@example.invalid";
	await input.updateComplete;
	shareDialog.shadowRoot?.querySelector("form")?.requestSubmit();
	await vi.waitFor(() => {
		expect(
			shareDialog.shadowRoot?.querySelector("wa-callout[variant=success]"),
		).not.toBeNull();
	});
	await settle();
	await shareDialog.updateComplete;
	const shareCard = findCard(shareDialog);
	expect(shareCard ? visibleText(cardRoot(shareCard)) : "").toBe("");
	expect(shareCard ? cardButtons(shareCard) : []).toHaveLength(0);
	shareHost.remove();

	// Fresh device storage offers it again.
	localStorage.clear();
	const third = await mountInvitations({
		invites: [makeInvite("MARKER_HU956_INV_3", "Feria")],
	});
	const thirdAccept = inviteButton(third.el, "Feria", "Accept");
	expect(thirdAccept).toBeDefined();
	thirdAccept?.click();
	await vi.waitFor(() => {
		expect(visibleCard(third.el)).not.toBeNull();
	});
	const thirdCard = visibleCard(third.el);
	expect(thirdCard).not.toBeNull();
	if (!thirdCard) return;
	await thirdCard.updateComplete;
	expect(findButton(thirdCard, TURN_ON_LABEL)).toBeDefined();
});

test("does not delay accepting or moving focus when notification checks never resolve", async () => {
	const counts: number[] = [];
	const onCount = (e: Event) =>
		counts.push((e as CustomEvent<{ count: number }>).detail.count);
	document.body.addEventListener("planu-invites-change", onCount);
	try {
		const { el, acceptInvite } = await mountInvitations({
			invites: [
				makeInvite("MARKER_HU956_INV_1", "Cena"),
				makeInvite("MARKER_HU956_INV_2", "Viaje"),
			],
			loadSettings: () => new Promise<NotificationSettings>(() => {}),
			loadPermission: () => new Promise<NotificationPermissionPort>(() => {}),
		});

		const accept = inviteButton(el, "Cena", "Accept");
		expect(accept).toBeDefined();
		accept?.click();
		await vi.waitFor(() => {
			expect(acceptInvite).toHaveBeenCalledTimes(1);
		});
		await vi.waitFor(() => {
			expect(counts.at(-1)).toBe(1);
		});
		await vi.waitFor(() => {
			expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe("Accept");
		});
		expect(el.shadowRoot?.textContent).not.toContain("Cena");
	} finally {
		document.body.removeEventListener("planu-invites-change", onCount);
	}
});

test("the push ask card does not cover remaining invitations or steal focus after accepting", async () => {
	const { el } = await mountInvitations({
		invites: [
			makeInvite("MARKER_HU956_INV_1", "Cena"),
			makeInvite("MARKER_HU956_INV_2", "Viaje"),
		],
	});

	const accept = inviteButton(el, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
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

	const nextAccept = inviteButton(el, "Viaje", "Accept");
	const nextDecline = inviteButton(el, "Viaje", "Decline");
	expect(nextAccept).toBeDefined();
	expect(nextDecline).toBeDefined();
	if (!nextAccept || !nextDecline) return;

	const cardRect = card.getBoundingClientRect();
	expect(cardRect.width).toBeGreaterThan(0);
	expect(cardRect.height).toBeGreaterThan(0);

	for (const target of [nextAccept, nextDecline]) {
		const rect = target.getBoundingClientRect();
		expect(rectsOverlap(cardRect, rect)).toBe(false);
	}

	await vi.waitFor(() => {
		expect(el.shadowRoot?.activeElement).toBe(nextAccept);
	});
});

test("accepting an invitation inside the inbox page shows at most one push ask card", async () => {
	window.history.pushState({}, "", "/app/inbox");
	await import("../inbox/inbox-page.js");
	const services = createServices({
		invites: [makeInvite("MARKER_HU956_INV_1", "Cena")],
	});
	const host = document.createElement("div");
	attachProviders(host, services);
	document.body.append(host);

	const page = document.createElement("planu-inbox-page") as LitElement;
	host.append(page);
	await page.updateComplete;
	const list = page.querySelector(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	await list.updateComplete;

	const accept = inviteButton(list, "Cena", "Accept");
	expect(accept).toBeDefined();
	accept?.click();
	await vi.waitFor(() => {
		expect(services.acceptInvite).toHaveBeenCalledTimes(1);
	});
	await settle();
	await page.updateComplete;
	await list.updateComplete;

	expect(findAllVisibleCards(page).length).toBeLessThanOrEqual(1);
});
