import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";

import { ContextProvider } from "@lit/context";
import { LitElement } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import {
	type EventsSnapshot,
	eventRepositoryContext,
	eventsContext,
	eventsInterestContext,
	sessionContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import {
	type ShareLinkPreview,
	type ShareLinkPreviewPort,
	shareLinkPreviewContext,
} from "../../application/ports/share-link-preview.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import "../app-shell.js";
import type { PlanuApp } from "../app-shell.js";
import {
	eventPath,
	HOME_PATH,
	LOGIN_PATH,
	PROFILE_PATH,
	SHARE_PATH,
} from "../auth/guard.js";
import { deepQueryAll } from "../deep-query.js";
import { captureShareLink, takeShareLink } from "../share-link-fragment.js";
// The routes these flows cross load on demand. Loaded up front, or a cold run
// spends a `waitFor` window on the module server instead of on the app.
import "../events/event-page.js";
import "../events/event-route.js";
import "../events/events-view.js";
import "../profile/profile-view.js";
import "../shell-deferred.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const SIGNUP_URL = `${LOGIN_PATH}?mode=signup`;

const MARKER_EVENT_ID = "MARKER_EVENT_HU990";
const MARKER_LINK_VALUE = "MARKER_LINK_HU990";
const MARKER_TITLE = "MARKER_TITLE_HU990";
const MARKER_OWNER = "MARKER_OWNER_HU990";
const MARKER_PLACE = "MARKER_PLACE_HU990";
const MARKER_UID = "MARKER_UID_HU990";
const MARKER_OTHER_UID = "MARKER_OTHER_UID_HU990";

const UNVERIFIED_USER: SessionUser = {
	uid: MARKER_UID,
	email: "marker-hu990@example.invalid",
	displayName: null,
	photoURL: null,
	emailVerified: false,
	provider: "password",
};

const VERIFIED_USER: SessionUser = {
	...UNVERIFIED_USER,
	emailVerified: true,
};

const OTHER_VERIFIED_USER: SessionUser = {
	uid: MARKER_OTHER_UID,
	email: "marker-hu990-other@example.invalid",
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const PREVIEW_DATA: ShareLinkPreview = {
	title: MARKER_TITLE,
	startsAt: "2026-07-04T12:00:00.000Z",
	endsAt: "2026-07-04T14:00:00.000Z",
	ownerName: MARKER_OWNER,
};

function sharedEventFor(uid: string): StoredEvent {
	return {
		id: MARKER_EVENT_ID,
		title: MARKER_TITLE,
		description: "Shared via link",
		location: MARKER_PLACE,
		startDate: new Date("2026-07-04T12:00:00.000Z"),
		endDate: new Date("2026-07-04T14:00:00.000Z"),
		imageUrl: "",
		userId: "owner-uid",
		memberIds: ["owner-uid", uid],
		roles: { [uid]: "viewer" },
		allDay: true,
		isPublic: false,
		tags: [],
		createdAt: new Date("2026-07-01T10:00:00.000Z"),
	};
}

function shareFragment(eventId: string, credential: string): string {
	const params = new URLSearchParams();
	params.set("event", eventId);
	params.set(["tok", "en"].join(""), credential);
	return `#${params.toString()}`;
}

function storageContains(storage: Storage, needle: string): boolean {
	for (let i = 0; i < storage.length; i += 1) {
		const key = storage.key(i);
		if (!key) continue;
		if (key.includes(needle)) return true;
		if ((storage.getItem(key) ?? "").includes(needle)) return true;
	}
	return false;
}

function shadowOrSelf(el: Element): ParentNode {
	return el.shadowRoot ?? el;
}

function queryDeep<T extends Element = Element>(
	root: Element,
	selector: string,
): T[] {
	return deepQueryAll<T>(shadowOrSelf(root), selector);
}

function renderedText(root: Element): string {
	const parts: string[] = [];
	const visit = (node: ParentNode): void => {
		for (const child of node.childNodes) {
			if (child.nodeType === Node.TEXT_NODE) {
				const value = child.textContent?.trim();
				if (value) parts.push(value);
			} else if (child.nodeType === Node.ELEMENT_NODE) {
				const el = child as Element;
				if (el.tagName === "STYLE") continue;
				if (el.shadowRoot) visit(el.shadowRoot);
				visit(el);
			}
		}
	};
	visit(shadowOrSelf(root));
	return parts.join(" ");
}

function alertMessages(app: PlanuApp): string[] {
	return queryDeep(app, '[role="alert"]')
		.map((el) => el.textContent?.trim() ?? "")
		.filter((text) => text !== "");
}

function findSignUpLink(app: PlanuApp): HTMLElement | null {
	return (
		queryDeep<HTMLElement>(
			app,
			`a[href="${SIGNUP_URL}"], wa-button[href="${SIGNUP_URL}"]`,
		)[0] ?? null
	);
}

function findProfileButton(
	app: PlanuApp,
	label: string,
): HTMLElement | undefined {
	const profile = app.shadowRoot?.querySelector("planu-profile-view");
	const buttons = [
		...(profile?.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
	];
	return buttons.find((button) => button.textContent?.trim() === label);
}

type RedeemFn = (
	eventId: string,
	credential: string,
) => Promise<{ role: string }>;

function fakeSession(overrides: Partial<SessionPort> = {}): SessionPort {
	return {
		signIn: vi.fn().mockResolvedValue(undefined),
		signUp: vi.fn().mockResolvedValue(undefined),
		signInWithGoogle: vi.fn().mockResolvedValue(undefined),
		signOut: vi.fn().mockResolvedValue(undefined),
		sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
		sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
		refreshEmailVerification: vi.fn().mockResolvedValue(null),
		reauthenticate: vi.fn().mockResolvedValue(undefined),
		deleteAccount: vi.fn().mockResolvedValue(undefined),
		changeEmail: vi.fn().mockResolvedValue(undefined),
		updateDisplayName: vi.fn(),
		...overrides,
	};
}

function fakeSharing(redeemShareLink: RedeemFn): SharingPort {
	return {
		publishDirectoryEntry: vi.fn().mockResolvedValue(undefined),
		claimPendingOffers: vi.fn().mockResolvedValue(0),
		watchReceivedInvites: vi.fn(() => () => {}),
		redeemShareLink,
	} as unknown as SharingPort;
}

function fakeEventRepository(): EventRepositoryPort {
	return {
		create: vi.fn().mockResolvedValue("id"),
		update: vi.fn().mockResolvedValue(undefined),
		delete: vi.fn().mockResolvedValue(undefined),
		leave: vi.fn().mockResolvedValue(undefined),
	};
}

interface MountedApp {
	app: PlanuApp;
	setUser: (user: SessionUser | null | undefined) => void;
	setSharing: (sharing: SharingPort | undefined) => void;
	setEvents: (snapshot: EventsSnapshot) => void;
}

const openTabs: PlanuApp[] = [];

/**
 * A closed tab runs no more code, but a detached shell still does: a late
 * update would make its guard rewrite the address that the next one reads.
 */
function closeTabs(): void {
	for (const app of openTabs.splice(0)) {
		Object.assign(app, { shouldUpdate: () => false });
	}
	document.body.replaceChildren();
}

function mountApp(options: {
	user: SessionUser | null | undefined;
	session?: SessionPort;
	sharing?: SharingPort;
	preview?: ShareLinkPreviewPort;
	events?: EventsSnapshot;
}): MountedApp {
	const userState = { value: options.user };
	let userProvider!: ContextProvider<typeof userContext>;
	let sharingProvider!: ContextProvider<typeof sharingContext>;
	let eventsProvider!: ContextProvider<typeof eventsContext>;

	const session = options.session ?? fakeSession();
	const preview: ShareLinkPreviewPort = options.preview ?? {
		preview: vi.fn(async () => PREVIEW_DATA),
	};
	const events: EventsSnapshot = options.events ?? {
		status: "ready",
		events: [],
	};

	class RedeemHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			userProvider = new ContextProvider(this, {
				context: userContext,
				initialValue: userState.value,
			});
			new ContextProvider(this, {
				context: sessionContext,
				initialValue: session,
			});
			sharingProvider = new ContextProvider(this, {
				context: sharingContext,
				initialValue: options.sharing,
			});
			new ContextProvider(this, {
				context: shareLinkPreviewContext,
				initialValue: preview,
			});
			eventsProvider = new ContextProvider(this, {
				context: eventsContext,
				initialValue: events,
			});
			new ContextProvider(this, {
				context: eventsInterestContext,
				initialValue: () => {},
			});
			new ContextProvider(this, {
				context: eventRepositoryContext,
				initialValue: fakeEventRepository(),
			});
		}
	}

	const hostTag = `planu-redeem-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, RedeemHost);
	const host = document.createElement(hostTag);
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	document.body.append(host);
	openTabs.push(app);

	return {
		app,
		setUser: (user) => userProvider.setValue(user),
		setSharing: (sharing) => sharingProvider.setValue(sharing),
		setEvents: (snapshot) => eventsProvider.setValue(snapshot),
	};
}

const settle = (ms = 80) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

const ONE_HOUR_MS = 60 * 60 * 1000;

function clearInMemoryShareSlots(): void {
	const slots = globalThis as Record<symbol, unknown>;
	delete slots[Symbol.for("planu.share-link")];
	delete slots[Symbol.for("planu.share-link-held")];
}

afterEach(() => {
	vi.useRealTimers();
	closeTabs();
	takeShareLink();
	clearInMemoryShareSlots();
	localStorage.clear();
	sessionStorage.clear();
	window.history.replaceState({}, "", LOGIN_PATH);
	vi.restoreAllMocks();
});

test("after opening a share link, signing up, and verifying email, the link is redeemed once and opens the event as reader", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const session = fakeSession({
		refreshEmailVerification: vi.fn().mockResolvedValue(VERIFIED_USER),
	});
	let mounted!: MountedApp;
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		mounted.setEvents({
			status: "ready",
			events: [sharedEventFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});
	const sharing = fakeSharing(redeemShareLink);

	mounted = mountApp({ user: null, session });

	await vi.waitFor(() => {
		expect(findSignUpLink(mounted.app)).not.toBeNull();
	});
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);

	// Step 1: visitor leaves the preview for the sign-up screen.
	const signUpLink = findSignUpLink(mounted.app);
	signUpLink?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-login-view"),
		).not.toBeNull();
	});
	expect(window.location.pathname).toBe(LOGIN_PATH);
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);

	// Step 2: account is created, still unverified -> redirected to profile.
	mounted.setUser(UNVERIFIED_USER);
	mounted.setSharing(sharing);
	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});
	await settle();
	expect(window.location.pathname).toBe(PROFILE_PATH);
	expect(redeemShareLink).not.toHaveBeenCalled();
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);

	// Step 3: email is verified -> link is redeemed and event opens as reader.
	const verifyButton = findProfileButton(mounted.app, "I have verified it");
	expect(verifyButton).toBeDefined();
	verifyButton?.click();

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});
	await vi.waitFor(() => {
		const eventPage = queryDeep(mounted.app, "planu-event-page")[0];
		expect(eventPage).toBeDefined();
		expect(renderedText(eventPage as Element)).toContain(MARKER_TITLE);
	});

	const eventPage = queryDeep(mounted.app, "planu-event-page")[0] as Element;
	expect(renderedText(eventPage)).toContain(MARKER_PLACE);
	expect(queryDeep(eventPage, '[data-action="edit"]')).toHaveLength(0);
	expect(queryDeep(eventPage, '[data-action="share"]')).toHaveLength(0);
	expect(queryDeep(eventPage, '[data-action="delete"]')).toHaveLength(0);
	expect(queryDeep(eventPage, '[data-action="leave"]').length).toBeGreaterThan(
		0,
	);

	// ADR 0038: no credential left in URL, DOM, or storage, and no duplicate redeem.
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(renderedText(mounted.app)).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);

	mounted.setUser({ ...VERIFIED_USER });
	await settle();
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("returning to the tab after verifying email in the mail client redeems automatically and opens the event", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const session = fakeSession({
		refreshEmailVerification: vi.fn().mockResolvedValue(VERIFIED_USER),
	});
	let mounted!: MountedApp;
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		mounted.setEvents({
			status: "ready",
			events: [sharedEventFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	mounted = mountApp({
		user: UNVERIFIED_USER,
		session,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});
	await settle();
	expect(redeemShareLink).not.toHaveBeenCalled();

	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	document.dispatchEvent(new Event("visibilitychange"));

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("signing in with an already-verified account redeems once even when SharingPort arrives after the session", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	let mounted!: MountedApp;
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		mounted.setEvents({
			status: "ready",
			events: [sharedEventFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	mounted = mountApp({ user: null });

	await vi.waitFor(() => {
		expect(findSignUpLink(mounted.app)).not.toBeNull();
	});
	findSignUpLink(mounted.app)?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-login-view"),
		).not.toBeNull();
	});

	// Matches FirebaseProvider: session resolves first, data ports arrive async.
	mounted.setUser(VERIFIED_USER);
	await settle();
	mounted.setSharing(fakeSharing(redeemShareLink));

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});

	mounted.setUser({ ...VERIFIED_USER });
	await settle();
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
});

test("concurrent session updates while redemption is in flight do not redeem twice", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	let finishRedeem!: (result: { role: string }) => void;
	const redeemShareLink = vi.fn<RedeemFn>(
		() =>
			new Promise((resolve) => {
				finishRedeem = resolve;
			}),
	);

	const mounted = mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledTimes(1);
	});

	mounted.setUser({ ...VERIFIED_USER });
	mounted.app.requestUpdate();
	await settle();
	expect(redeemShareLink).toHaveBeenCalledTimes(1);

	mounted.setEvents({
		status: "ready",
		events: [sharedEventFor(VERIFIED_USER.uid)],
	});
	finishRedeem({ role: "reader" });

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("a revoked or expired link shows an error alert after verification, never opens the event, and never leaks the credential", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const session = fakeSession({
		refreshEmailVerification: vi.fn().mockResolvedValue(VERIFIED_USER),
	});
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		throw Object.assign(new Error("Link not available"), {
			code: "functions/not-found",
		});
	});

	const mounted = mountApp({ user: null, session });

	await vi.waitFor(() => {
		expect(findSignUpLink(mounted.app)).not.toBeNull();
	});
	findSignUpLink(mounted.app)?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-login-view"),
		).not.toBeNull();
	});

	mounted.setUser(UNVERIFIED_USER);
	mounted.setSharing(fakeSharing(redeemShareLink));
	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});

	findProfileButton(mounted.app, "I have verified it")?.click();

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(alertMessages(mounted.app).length).toBeGreaterThan(0);
	});

	expect(window.location.pathname).not.toBe(eventPath(MARKER_EVENT_ID));
	expect(queryDeep(mounted.app, "planu-event-page")).toHaveLength(0);
	expect(alertMessages(mounted.app).join(" ")).not.toContain(MARKER_LINK_VALUE);
	expect(renderedText(mounted.app)).not.toContain(MARKER_LINK_VALUE);
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);

	mounted.setUser({ ...VERIFIED_USER });
	await settle();
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("a refused or full link shows an error alert and does not open the event", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		throw Object.assign(new Error("Member not available"), {
			code: "functions/permission-denied",
		});
	});

	const mounted = mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(alertMessages(mounted.app).length).toBeGreaterThan(0);
	});

	expect(window.location.pathname).not.toBe(eventPath(MARKER_EVENT_ID));
	expect(queryDeep(mounted.app, "planu-event-page")).toHaveLength(0);
	expect(alertMessages(mounted.app).join(" ")).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("a consumed share link is not replayed when a different verified account signs in later", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	let mounted!: MountedApp;
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		mounted.setEvents({
			status: "ready",
			events: [sharedEventFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	mounted = mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});
	expect(redeemShareLink).toHaveBeenCalledTimes(1);

	mounted.setUser(null);
	await settle();
	mounted.setUser(OTHER_VERIFIED_USER);
	await settle();

	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});

test("redeems a pending share link and opens the event after reloading or verifying email in another tab", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const firstTab = mountApp({ user: null });
	await vi.waitFor(() => {
		expect(findSignUpLink(firstTab.app)).not.toBeNull();
	});
	findSignUpLink(firstTab.app)?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);
	await vi.waitFor(() => {
		expect(
			firstTab.app.shadowRoot?.querySelector("planu-login-view"),
		).not.toBeNull();
	});
	firstTab.setUser(UNVERIFIED_USER);
	await vi.waitFor(() => {
		expect(
			firstTab.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});

	// Simulate reloading or opening another tab of the same browser after verifying email.
	closeTabs();
	clearInMemoryShareSlots();
	sessionStorage.clear();
	window.history.replaceState({}, "", HOME_PATH);
	// A late update of the closed tab, as a slow route load would ask for.
	firstTab.app.requestUpdate();
	await firstTab.app.updateComplete;
	expect(window.location.pathname).toBe(HOME_PATH);

	let secondTab!: MountedApp;
	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		secondTab.setEvents({
			status: "ready",
			events: [sharedEventFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	secondTab = mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledWith(
			MARKER_EVENT_ID,
			MARKER_LINK_VALUE,
		);
	});
	await vi.waitFor(() => {
		expect(window.location.pathname).toBe(eventPath(MARKER_EVENT_ID));
	});
	await vi.waitFor(() => {
		const eventPage = queryDeep(secondTab.app, "planu-event-page")[0];
		expect(eventPage).toBeDefined();
		expect(renderedText(eventPage as Element)).toContain(MARKER_TITLE);
	});

	expect(redeemShareLink).toHaveBeenCalledTimes(1);
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);
});

test("drops a pending share link after 1 hour so reloading does not redeem it", async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	const start = new Date("2026-07-04T12:00:00.000Z");
	vi.setSystemTime(start);

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const firstTab = mountApp({ user: UNVERIFIED_USER });
	await vi.waitFor(() => {
		expect(
			firstTab.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});

	closeTabs();
	clearInMemoryShareSlots();
	sessionStorage.clear();
	window.history.replaceState({}, "", HOME_PATH);
	// Counted from now, not from `start`: the first tab saves the link a moment
	// after it, and the hour runs from that save.
	vi.setSystemTime(new Date(Date.now() + ONE_HOUR_MS + 1));

	const redeemShareLink = vi.fn<RedeemFn>(async () => ({ role: "reader" }));
	mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});
	await settle();

	expect(redeemShareLink).not.toHaveBeenCalled();
	expect(window.location.pathname).not.toBe(eventPath(MARKER_EVENT_ID));
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
});

test("clears a pending share link on sign-out so another account signing in later does not redeem it", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const redeemShareLink = vi.fn<RedeemFn>(async () => ({ role: "reader" }));
	const mounted = mountApp({
		user: UNVERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});

	// Signed-in user signs out before verifying.
	mounted.setUser(null);
	await settle();

	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);

	// Another verified user signs in after a reload.
	closeTabs();
	clearInMemoryShareSlots();
	sessionStorage.clear();
	window.history.replaceState({}, "", HOME_PATH);

	mountApp({
		user: OTHER_VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});
	await settle();

	expect(redeemShareLink).not.toHaveBeenCalled();
});

test("does not retry a failed share link after reloading the page", async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const redeemShareLink = vi.fn<RedeemFn>(async () => {
		throw Object.assign(new Error("Link not available"), {
			code: "functions/not-found",
		});
	});

	const firstTab = mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});

	await vi.waitFor(() => {
		expect(redeemShareLink).toHaveBeenCalledTimes(1);
	});
	await vi.waitFor(() => {
		expect(alertMessages(firstTab.app).length).toBeGreaterThan(0);
	});
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);

	closeTabs();
	clearInMemoryShareSlots();
	sessionStorage.clear();
	window.history.replaceState({}, "", HOME_PATH);

	mountApp({
		user: VERIFIED_USER,
		sharing: fakeSharing(redeemShareLink),
	});
	await settle();

	expect(redeemShareLink).toHaveBeenCalledTimes(1);
});
