import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../app-shell.js";
import "./share-preview-page.js";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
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
import {
	type AnalyticsPort,
	analyticsContext,
} from "../../application/ports/analytics.js";
import {
	type ErrorReporterPort,
	errorReporterContext,
} from "../../application/ports/error-reporter.js";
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
import { initLocale } from "../../i18n/localization.js";
import type { PlanuApp } from "../app-shell.js";
import {
	eventPath,
	LOGIN_PATH,
	PROFILE_PATH,
	SHARE_PATH,
} from "../auth/guard.js";
import { deepQueryAll } from "../deep-query.js";
import {
	captureShareLink,
	takeLinkToRedeem,
	takeShareLink,
} from "../share-link-fragment.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const MARKER_EVENT_ID = "MARKER_EVENT_HU1193";
const MARKER_LINK_VALUE = "MARKER_LINK_HU1193";
const MARKER_TITLE = "MARKER_TITLE_HU1193";
const MARKER_OWNER = "MARKER_OWNER_HU1193";
const MARKER_PLACE = "MARKER_PLACE_HU1193";
const MARKER_UID = "MARKER_UID_HU1193";

const UNVERIFIED_USER: SessionUser = {
	uid: MARKER_UID,
	email: "marker-hu1193@example.invalid",
	displayName: null,
	photoURL: null,
	emailVerified: false,
	provider: "password",
};

const VERIFIED_USER: SessionUser = {
	...UNVERIFIED_USER,
	emailVerified: true,
};

const DATED_PREVIEW: ShareLinkPreview = {
	title: MARKER_TITLE,
	startsAt: "2026-07-04T12:00:00.000Z",
	endsAt: "2026-07-04T14:00:00.000Z",
	ownerName: MARKER_OWNER,
};

function sharedPlanFor(uid: string): StoredEvent {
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
				if (
					el.tagName === "STYLE" ||
					el.getAttribute("aria-hidden") === "true" ||
					el.classList.contains("wa-visually-hidden")
				) {
					continue;
				}
				if (el.shadowRoot) visit(el.shadowRoot);
				visit(el);
			}
		}
	};
	visit(shadowOrSelf(root));
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

function findActionByText(root: Element, label: string): HTMLElement | null {
	const normalized = label.trim().toLowerCase();
	const controls = queryDeep<HTMLElement>(root, "a, button, wa-button");
	return (
		controls.find(
			(el) => renderedText(el).trim().toLowerCase() === normalized,
		) ?? null
	);
}

function isPrimaryControl(el: HTMLElement | null): boolean {
	if (!el) return false;
	return (
		el.classList.contains("wa-brand") || el.getAttribute("variant") === "brand"
	);
}

function isVisiblyRendered(el: HTMLElement | null): boolean {
	if (!el) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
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

function spyConsoleLogs(): string[] {
	const entries: string[] = [];
	for (const level of ["log", "info", "warn", "error", "debug"] as const) {
		vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
			entries.push(args.map(String).join(" "));
		});
	}
	return entries;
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

function fakeAnalytics(): AnalyticsPort & {
	calls: Array<{ name: string; payload: unknown }>;
} {
	const calls: Array<{ name: string; payload: unknown }> = [];
	return {
		calls,
		trackSignUp: vi.fn(() => {
			calls.push({ name: "sign_up", payload: undefined });
		}),
		trackFirstEventCreated: vi.fn(() => {
			calls.push({ name: "first_event_created", payload: undefined });
		}),
		trackShare: vi.fn((params) => {
			calls.push({ name: "share", payload: params });
		}),
		trackAiUsed: vi.fn((params) => {
			calls.push({ name: "ai_used", payload: params });
		}),
	};
}

function fakeErrorReporter(): ErrorReporterPort & {
	reports: Array<{ error: unknown; context: string }>;
} {
	const reports: Array<{ error: unknown; context: string }> = [];
	return {
		reports,
		report: vi.fn((error: unknown, context: string) => {
			reports.push({ error, context });
		}),
	};
}

interface MountedApp {
	host: HTMLElement;
	app: PlanuApp;
	analytics: ReturnType<typeof fakeAnalytics>;
	errorReporter: ReturnType<typeof fakeErrorReporter>;
	setUser: (user: SessionUser | null | undefined) => void;
	setSharing: (sharing: SharingPort | undefined) => void;
	setEvents: (snapshot: EventsSnapshot) => void;
}

function mountApp(options: {
	user: SessionUser | null | undefined;
	session?: SessionPort;
	sharing?: SharingPort;
	preview?: ShareLinkPreviewPort;
	events?: EventsSnapshot;
}): MountedApp {
	let userProvider!: ContextProvider<typeof userContext>;
	let sharingProvider!: ContextProvider<typeof sharingContext>;
	let eventsProvider!: ContextProvider<typeof eventsContext>;

	const session = options.session ?? fakeSession();
	const preview: ShareLinkPreviewPort = options.preview ?? {
		preview: vi.fn(async () => DATED_PREVIEW),
	};
	const events: EventsSnapshot = options.events ?? {
		status: "ready",
		events: [],
	};
	const analytics = fakeAnalytics();
	const errorReporter = fakeErrorReporter();

	class LoginLinkAppHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			userProvider = new ContextProvider(this, {
				context: userContext,
				initialValue: options.user,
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
			new ContextProvider(this, {
				context: analyticsContext,
				initialValue: analytics,
			});
			new ContextProvider(this, {
				context: errorReporterContext,
				initialValue: errorReporter,
			});
		}
	}

	const hostTag = `planu-login-link-app-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, LoginLinkAppHost);
	const host = document.createElement(hostTag);
	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	document.body.append(host);

	return {
		host,
		app,
		analytics,
		errorReporter,
		setUser: (user) => userProvider.setValue(user),
		setSharing: (sharing) => sharingProvider.setValue(sharing),
		setEvents: (snapshot) => eventsProvider.setValue(snapshot),
	};
}

function mountPreviewPage(
	port: ShareLinkPreviewPort,
	user: SessionUser | null | undefined = null,
): {
	host: HTMLElement;
	page: LitElement;
} {
	class PreviewHost extends LitElement {
		protected override createRenderRoot() {
			return this;
		}
		constructor() {
			super();
			new ContextProvider(this, { context: userContext, initialValue: user });
			new ContextProvider(this, {
				context: shareLinkPreviewContext,
				initialValue: port,
			});
		}
	}
	const hostTag = `planu-login-link-preview-host-${Math.random().toString(36).slice(2, 8)}`;
	customElements.define(hostTag, PreviewHost);
	const host = document.createElement(hostTag);
	const page = document.createElement("planu-share-preview-page") as LitElement;
	host.append(page);
	document.body.append(host);
	return { host, page };
}

const settle = (ms = 80) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

afterEach(() => {
	document.body.replaceChildren();
	takeShareLink();
	takeLinkToRedeem();
	localStorage.clear();
	sessionStorage.clear();
	window.history.replaceState({}, "", LOGIN_PATH);
	vi.restoreAllMocks();
});

test('signed-out share preview offers "Save it to my plans" and visibly below it "I already have an account: sign in", and passes axe', async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const { host, page } = mountPreviewPage(
		{ preview: vi.fn(async () => DATED_PREVIEW) },
		null,
	);

	await vi.waitFor(() => {
		expect(renderedText(page)).toContain(MARKER_TITLE);
	});

	const saveControl = findActionByText(page, "Save it to my plans");
	const signInControl = findActionByText(
		page,
		"I already have an account: sign in",
	);

	expect(saveControl).not.toBeNull();
	expect(signInControl).not.toBeNull();
	expect(isPrimaryControl(saveControl)).toBe(true);
	expect(isPrimaryControl(signInControl)).toBe(false);
	expect(isVisiblyRendered(saveControl)).toBe(true);
	expect(isVisiblyRendered(signInControl)).toBe(true);

	const position =
		saveControl && signInControl
			? saveControl.compareDocumentPosition(signInControl)
			: 0;
	expect(position & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

	const saveRect = saveControl?.getBoundingClientRect();
	const signInRect = signInControl?.getBoundingClientRect();
	expect(signInRect?.top).toBeGreaterThanOrEqual(saveRect?.bottom ?? 0);

	const signInHref = signInControl?.getAttribute("href") ?? "";
	expect(signInHref.startsWith(LOGIN_PATH)).toBe(true);
	expect(signInHref).not.toContain("mode=signup");
	expect(renderedText(page)).not.toContain(MARKER_LINK_VALUE);
	expect(page.innerHTML).not.toContain(MARKER_LINK_VALUE);

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test('signed-out visitor clicking "I already have an account: sign in" opens login in sign-in mode and signing in saves the plan on return', async () => {
	const logs = spyConsoleLogs();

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
			events: [sharedPlanFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	mounted = mountApp({ user: null });

	await vi.waitFor(() => {
		expect(
			findActionByText(mounted.app, "I already have an account: sign in"),
		).not.toBeNull();
	});

	const signInControl = findActionByText(
		mounted.app,
		"I already have an account: sign in",
	);
	const click = new MouseEvent("click", {
		bubbles: true,
		composed: true,
		cancelable: true,
	});
	signInControl?.dispatchEvent(click);
	expect(click.defaultPrevented).toBe(true);

	await vi.waitFor(() => {
		const login = mounted.app.shadowRoot?.querySelector("planu-login-view");
		expect(login).not.toBeNull();
		expect(
			login?.shadowRoot?.querySelector("wa-tab-group")?.getAttribute("active"),
		).toBe("signin");
	});
	expect(window.location.pathname).toBe(LOGIN_PATH);
	expect(new URLSearchParams(window.location.search).get("mode")).not.toBe(
		"signup",
	);

	// Existing verified account signs in without opening the share link again.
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
	await vi.waitFor(() => {
		const eventPage = queryDeep(mounted.app, "planu-event-page")[0];
		expect(eventPage).toBeDefined();
		expect(renderedText(eventPage as Element)).toContain(MARKER_TITLE);
	});

	expect(redeemShareLink).toHaveBeenCalledTimes(1);
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(renderedText(mounted.app)).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);
	expect(logs.join(" ")).not.toContain(MARKER_LINK_VALUE);
	expect(JSON.stringify(mounted.analytics.calls)).not.toContain(
		MARKER_LINK_VALUE,
	);
	expect(JSON.stringify(mounted.errorReporter.reports)).not.toContain(
		MARKER_LINK_VALUE,
	);
});

test('signed-out visitor clicking "Save it to my plans" opens login in sign-up mode and creating an account saves the plan on return', async () => {
	const logs = spyConsoleLogs();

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
			events: [sharedPlanFor(VERIFIED_USER.uid)],
		});
		return { role: "reader" };
	});

	mounted = mountApp({ user: null, session });

	await vi.waitFor(() => {
		expect(findActionByText(mounted.app, "Save it to my plans")).not.toBeNull();
	});

	const saveControl = findActionByText(mounted.app, "Save it to my plans");
	const click = new MouseEvent("click", {
		bubbles: true,
		composed: true,
		cancelable: true,
	});
	saveControl?.dispatchEvent(click);
	expect(click.defaultPrevented).toBe(true);

	await vi.waitFor(() => {
		const login = mounted.app.shadowRoot?.querySelector("planu-login-view");
		expect(login).not.toBeNull();
		expect(
			login?.shadowRoot?.querySelector("wa-tab-group")?.getAttribute("active"),
		).toBe("signup");
	});
	expect(window.location.pathname).toBe(LOGIN_PATH);
	expect(window.location.search).toBe("?mode=signup");

	mounted.setUser(UNVERIFIED_USER);
	mounted.setSharing(fakeSharing(redeemShareLink));

	await vi.waitFor(() => {
		expect(
			mounted.app.shadowRoot?.querySelector("planu-profile-view"),
		).not.toBeNull();
	});
	await settle();
	expect(window.location.pathname).toBe(PROFILE_PATH);
	expect(redeemShareLink).not.toHaveBeenCalled();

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

	expect(redeemShareLink).toHaveBeenCalledTimes(1);
	expect(window.location.href).not.toContain(MARKER_LINK_VALUE);
	expect(renderedText(mounted.app)).not.toContain(MARKER_LINK_VALUE);
	expect(storageContains(localStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(storageContains(sessionStorage, MARKER_LINK_VALUE)).toBe(false);
	expect(document.cookie).not.toContain(MARKER_LINK_VALUE);
	expect(logs.join(" ")).not.toContain(MARKER_LINK_VALUE);
	expect(JSON.stringify(mounted.analytics.calls)).not.toContain(
		MARKER_LINK_VALUE,
	);
	expect(JSON.stringify(mounted.errorReporter.reports)).not.toContain(
		MARKER_LINK_VALUE,
	);
});

test('signed-in visitors (verified or unverified) do not see "I already have an account: sign in"', async () => {
	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const unverified = mountPreviewPage(
		{ preview: vi.fn(async () => DATED_PREVIEW) },
		UNVERIFIED_USER,
	);

	await vi.waitFor(() => {
		expect(renderedText(unverified.page)).toContain(MARKER_TITLE);
	});

	expect(
		findActionByText(unverified.page, "I already have an account: sign in"),
	).toBeNull();
	unverified.host.remove();

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const verified = mountPreviewPage(
		{ preview: vi.fn(async () => DATED_PREVIEW) },
		VERIFIED_USER,
	);
	await verified.page.updateComplete;
	await settle();

	expect(
		findActionByText(verified.page, "I already have an account: sign in"),
	).toBeNull();
});

test('Spanish locale renders "Guardarlo en mis planes" and, visibly below it, "Ya tengo cuenta: entrar"', async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	window.history.replaceState(
		{},
		"",
		`${SHARE_PATH}${shareFragment(MARKER_EVENT_ID, MARKER_LINK_VALUE)}`,
	);
	captureShareLink(window.location, window.history);

	const { page } = mountPreviewPage(
		{ preview: vi.fn(async () => DATED_PREVIEW) },
		null,
	);

	await vi.waitFor(() => {
		expect(renderedText(page)).toContain(MARKER_TITLE);
	});

	const saveControl = findActionByText(page, "Guardarlo en mis planes");
	const signInControl = findActionByText(page, "Ya tengo cuenta: entrar");

	expect(saveControl).not.toBeNull();
	expect(signInControl).not.toBeNull();
	expect(isPrimaryControl(saveControl)).toBe(true);
	expect(isPrimaryControl(signInControl)).toBe(false);
	expect(isVisiblyRendered(saveControl)).toBe(true);
	expect(isVisiblyRendered(signInControl)).toBe(true);

	const position =
		saveControl && signInControl
			? saveControl.compareDocumentPosition(signInControl)
			: 0;
	expect(position & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

	const saveRect = saveControl?.getBoundingClientRect();
	const signInRect = signInControl?.getBoundingClientRect();
	expect(signInRect?.top).toBeGreaterThanOrEqual(saveRect?.bottom ?? 0);
});
