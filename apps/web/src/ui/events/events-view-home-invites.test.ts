import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	type EventsSnapshot,
	eventsContext,
	eventsInterestContext,
	userContext,
} from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import "../app-shell.js";
import type { PlanuApp } from "../app-shell.js";
import "./events-view.js";
import type { PlanuEventsView } from "./events-view.js";

// index.html puts the theme class on <html>; the test page has none.
document.documentElement.classList.add("wa-theme-planu", "wa-light");

const VIEW_KEY = "planu.events.view";
const INITIAL_URL = window.location.pathname + window.location.search;

const VERIFIED_USER: SessionUser = {
	uid: "u-home-invites",
	email: "guest@example.com",
	displayName: "Guest",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const UNVERIFIED_USER: SessionUser = {
	...VERIFIED_USER,
	emailVerified: false,
};

function makeEvent(
	id: string,
	overrides: Partial<StoredEvent> = {},
): StoredEvent {
	return {
		id,
		title: id,
		description: "",
		location: "",
		startDate: new Date("2027-03-10T18:00:00Z"),
		endDate: new Date("2027-03-10T20:00:00Z"),
		imageUrl: "",
		userId: VERIFIED_USER.uid,
		memberIds: [VERIFIED_USER.uid],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: [],
		createdAt: null,
		...overrides,
	};
}

function makeInvite(id: string): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle: id,
		inviteeUid: VERIFIED_USER.uid,
		invitedByName: "Ana",
		role: "viewer",
	};
}

/**
 * Fan-out fake for `SharingPort`: every active listener (header link, home
 * empty state, inbox page list) receives updates just like Firestore does.
 */
function fakeSharing() {
	let current: ReceivedInvite[] = [];
	const listeners = new Set<(invites: ReceivedInvite[]) => void>();
	const unsubscribes: ReturnType<typeof vi.fn>[] = [];

	const emit = (next: ReceivedInvite[]) => {
		current = next;
		for (const listener of [...listeners]) listener(current);
	};

	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			listeners.add(next);
			const stop = vi.fn(() => {
				listeners.delete(next);
			});
			unsubscribes.push(stop);
			return stop;
		},
	);

	const acceptInvite = vi.fn(async (invite: ReceivedInvite) => {
		emit(current.filter((item) => item.id !== invite.id));
	});

	const declineInvite = vi.fn(async (inviteId: string) => {
		emit(current.filter((item) => item.id !== inviteId));
	});

	return {
		port: {
			watchReceivedInvites,
			acceptInvite,
			declineInvite,
		} as unknown as SharingPort,
		watchReceivedInvites,
		acceptInvite,
		declineInvite,
		unsubscribes,
		push: emit,
	};
}

function mountEventsView(options: {
	snapshot: EventsSnapshot;
	user?: SessionUser | null;
	sharing: SharingPort;
	view?: "cards" | "calendar" | "agenda";
}) {
	if (options.view) localStorage.setItem(VIEW_KEY, options.view);
	else localStorage.removeItem(VIEW_KEY);

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: options.user === undefined ? VERIFIED_USER : options.user,
	});
	const events = new ContextProvider(host, {
		context: eventsContext,
		initialValue: options.snapshot,
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => {},
	});
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: options.sharing,
	});
	document.body.append(host);

	const view = document.createElement("planu-events-view") as PlanuEventsView;
	host.append(view);
	return { host, view, events };
}

function mountApp(options: {
	path: string;
	snapshot: EventsSnapshot;
	user: SessionUser;
	sharing: SharingPort;
}) {
	window.history.pushState({}, "", options.path);
	localStorage.removeItem(VIEW_KEY);

	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: options.user,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: options.snapshot,
	});
	new ContextProvider(host, {
		context: eventsInterestContext,
		initialValue: () => {},
	});
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: options.sharing,
	});
	document.body.append(host);

	const app = document.createElement("planu-app") as PlanuApp;
	host.append(app);
	return { host, app };
}

/** Text a screen reader reads inside `root`, skipping `<style>` and `aria-hidden="true"`. */
function accessibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as Element;
		if (el.tagName === "STYLE" || el.getAttribute("aria-hidden") === "true") {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Visible indicator elements inside the header menu trigger. */
function triggerMarks(trigger: Element): Element[] {
	return [...trigger.querySelectorAll("*")].filter((child) => {
		if (
			child.tagName === "STYLE" ||
			child.closest("svg") ||
			child.classList.contains("wa-visually-hidden")
		) {
			return false;
		}
		const box = child.getBoundingClientRect();
		return box.width > 0 && box.height > 0;
	});
}

afterEach(() => {
	document.body.replaceChildren();
	localStorage.removeItem(VIEW_KEY);
	window.history.replaceState({}, "", INITIAL_URL);
});

test("home does not render the invitations block in list view", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [makeEvent("MARKER_EVENT_LIST")] },
		sharing: sharing.port,
		view: "cards",
	});
	await view.updateComplete;
	sharing.push([makeInvite("MARKER_INV_LIST")]);
	await view.updateComplete;

	expect(view.shadowRoot?.querySelector("planu-event-groups")).not.toBeNull();
	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(view.shadowRoot?.textContent ?? "").not.toContain("MARKER_INV_LIST");
	expect(view.shadowRoot?.textContent ?? "").not.toContain("invited you to");
});

test("home does not render the invitations block in calendar view", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [makeEvent("MARKER_EVENT_CAL")] },
		sharing: sharing.port,
		view: "calendar",
	});
	await view.updateComplete;
	sharing.push([makeInvite("MARKER_INV_CAL")]);
	await view.updateComplete;

	expect(view.shadowRoot?.querySelector("planu-calendar-view")).not.toBeNull();
	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(view.shadowRoot?.textContent ?? "").not.toContain("MARKER_INV_CAL");
	expect(view.shadowRoot?.textContent ?? "").not.toContain("invited you to");
});

test("home does not render the invitations block in agenda view", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [makeEvent("MARKER_EVENT_AGENDA")] },
		sharing: sharing.port,
		view: "agenda",
	});
	await view.updateComplete;
	sharing.push([makeInvite("MARKER_INV_AGENDA")]);
	await view.updateComplete;

	expect(view.shadowRoot?.querySelector("planu-agenda-view")).not.toBeNull();
	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(view.shadowRoot?.textContent ?? "").not.toContain("MARKER_INV_AGENDA");
	expect(view.shadowRoot?.textContent ?? "").not.toContain("invited you to");
});

test("home does not render the invitations block in loading, error or empty states", async () => {
	const snapshots: EventsSnapshot[] = [
		{ status: "loading", events: [] },
		{ status: "error", events: [] },
		{ status: "ready", events: [] },
	];

	for (const snapshot of snapshots) {
		const sharing = fakeSharing();
		const { host, view } = mountEventsView({
			snapshot,
			sharing: sharing.port,
		});
		await view.updateComplete;
		sharing.push([makeInvite("MARKER_INV_STATE")]);
		await view.updateComplete;

		expect(
			view.shadowRoot?.querySelector("planu-invitations-inbox"),
			`status=${snapshot.status}`,
		).toBeNull();
		expect(
			view.shadowRoot?.textContent ?? "",
			`status=${snapshot.status}`,
		).not.toContain("MARKER_INV_STATE");
		host.remove();
	}
});

test("with no events and pending invitations from sharingContext, empty state explains and links to the inbox", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [] },
		sharing: sharing.port,
	});
	await view.updateComplete;

	expect(sharing.watchReceivedInvites).toHaveBeenCalledWith(
		VERIFIED_USER.uid,
		expect.any(Function),
	);

	sharing.push([makeInvite("MARKER_INV_EMPTY")]);
	await view.updateComplete;

	const empty = view.shadowRoot?.querySelector(".empty");
	const link = empty?.querySelector<HTMLAnchorElement>('a[href="/app/inbox"]');

	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(view.shadowRoot?.querySelector("planu-empty-state")).toBeNull();
	expect(empty?.textContent ?? "").toMatch(/invit/i);
	expect(link).not.toBeNull();
	expect(link?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
});

test("clicking the inbox link in the empty state navigates to /app/inbox via planu-navigate", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [] },
		sharing: sharing.port,
	});
	await view.updateComplete;
	sharing.push([makeInvite("MARKER_INV_LINK")]);
	await view.updateComplete;

	const navigated: unknown[] = [];
	view.addEventListener("planu-navigate", (event) => {
		navigated.push((event as CustomEvent).detail);
	});

	const link = view.shadowRoot?.querySelector<HTMLAnchorElement>(
		'.empty a[href="/app/inbox"]',
	);
	expect(link).not.toBeNull();

	const click = new MouseEvent("click", {
		bubbles: true,
		composed: true,
		cancelable: true,
	});
	link?.dispatchEvent(click);

	expect(click.defaultPrevented).toBe(true);
	expect(navigated).toEqual([{ path: "/app/inbox" }]);
});

test("when the last pending invitation is gone, the empty state switches back to planu-empty-state", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [] },
		sharing: sharing.port,
	});
	await view.updateComplete;

	sharing.push([makeInvite("MARKER_INV_LAST")]);
	await view.updateComplete;
	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(
		view.shadowRoot?.querySelector('.empty a[href="/app/inbox"]'),
	).not.toBeNull();
	expect(view.shadowRoot?.querySelector("planu-empty-state")).toBeNull();

	sharing.push([]);
	await view.updateComplete;
	expect(
		view.shadowRoot?.querySelector('.empty a[href="/app/inbox"]'),
	).toBeNull();
	expect(view.shadowRoot?.querySelector("planu-empty-state")).not.toBeNull();
});

test("with an unverified user, home does not subscribe to invitations or link to the inbox", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [] },
		user: UNVERIFIED_USER,
		sharing: sharing.port,
	});
	await view.updateComplete;

	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(sharing.watchReceivedInvites).not.toHaveBeenCalled();
	expect(
		view.shadowRoot?.querySelector('.empty a[href="/app/inbox"]'),
	).toBeNull();
	expect(view.shadowRoot?.querySelector("planu-empty-state")).not.toBeNull();
});

test("with events filtered out and pending invitations, home keeps the filter empty message without the inbox link", async () => {
	const sharing = fakeSharing();
	const { view } = mountEventsView({
		snapshot: { status: "ready", events: [makeEvent("MARKER_EVENT_OWN")] },
		sharing: sharing.port,
	});
	await view.updateComplete;
	sharing.push([makeInvite("MARKER_INV_FILTERED")]);
	await view.updateComplete;

	view.shadowRoot?.querySelector("planu-event-filters")?.dispatchEvent(
		new CustomEvent("planu-filters-change", {
			detail: {
				searchTerm: "",
				ownership: "shared",
				tags: [],
			},
		}),
	);
	await view.updateComplete;

	expect(view.shadowRoot?.querySelector("planu-invitations-inbox")).toBeNull();
	expect(
		view.shadowRoot?.querySelector('.empty a[href="/app/inbox"]'),
	).toBeNull();
	expect(view.shadowRoot?.querySelector(".empty p")?.textContent?.trim()).toBe(
		"Nobody has shared an event with you yet.",
	);
});

test("from home to inbox, header menu mark and count stay in sync when accepting and declining", async () => {
	const sharing = fakeSharing();
	const { app } = mountApp({
		path: "/app",
		snapshot: { status: "ready", events: [] },
		user: VERIFIED_USER,
		sharing: sharing.port,
	});

	const eventsView = await vi.waitFor(() => {
		const found = app.shadowRoot?.querySelector("planu-events-view");
		if (!found) throw new Error("events view not mounted yet");
		return found as PlanuEventsView;
	});

	await vi.waitFor(() => {
		const inboxLink = app.shadowRoot?.querySelector("planu-inbox-link");
		if (!inboxLink) throw new Error("inbox link not loaded yet");
		expect(
			sharing.watchReceivedInvites.mock.calls.length,
		).toBeGreaterThanOrEqual(2);
	});

	sharing.push([makeInvite("MARKER_INV_ACC"), makeInvite("MARKER_INV_DEC")]);
	await eventsView.updateComplete;
	await app.updateComplete;

	expect(
		eventsView.shadowRoot?.querySelector("planu-invitations-inbox"),
	).toBeNull();

	const trigger = app.shadowRoot?.querySelector(
		'header wa-dropdown [slot="trigger"]',
	);
	expect(trigger).not.toBeNull();
	await vi.waitFor(() => {
		const link = app.shadowRoot?.querySelector("planu-inbox-link");
		expect(link?.querySelector(".count")?.textContent?.trim()).toBe("2");
		expect(accessibleText(link as Node)).toContain("Pending invitations: 2");
		expect(triggerMarks(trigger as Element).length).toBeGreaterThan(0);
	});

	const inboxAnchor = eventsView.shadowRoot?.querySelector<HTMLAnchorElement>(
		'.empty a[href="/app/inbox"]',
	);
	expect(inboxAnchor).not.toBeNull();
	inboxAnchor?.click();

	const inboxPage = await vi.waitFor(() => {
		const found = app.shadowRoot?.querySelector("planu-inbox-page");
		if (!found) throw new Error("inbox page not mounted yet");
		return found;
	});

	expect(window.location.pathname).toBe("/app/inbox");

	const list = inboxPage.querySelector("planu-invitations-inbox");
	expect(list).not.toBeNull();

	// Accept the first invitation from the inbox page.
	const acceptButton = await vi.waitFor(() => {
		const item = list?.shadowRoot?.querySelector(
			'li[data-invite="MARKER_INV_ACC"]',
		);
		const button = item?.querySelector<HTMLElement>(
			'wa-button[variant="brand"]',
		);
		if (!button) throw new Error("accept button not rendered yet");
		return button;
	});
	acceptButton.click();

	await vi.waitFor(() => {
		expect(sharing.acceptInvite).toHaveBeenCalledTimes(1);
		const link = app.shadowRoot?.querySelector("planu-inbox-link");
		expect(link?.querySelector(".count")?.textContent?.trim()).toBe("1");
		expect(accessibleText(link as Node)).toContain("Pending invitations: 1");
		expect(triggerMarks(trigger as Element).length).toBeGreaterThan(0);
	});

	// Decline the second invitation from the inbox page.
	const declineButton = await vi.waitFor(() => {
		const item = list?.shadowRoot?.querySelector(
			'li[data-invite="MARKER_INV_DEC"]',
		);
		const button = item?.querySelector<HTMLElement>(
			'wa-button[appearance="plain"]',
		);
		if (!button) throw new Error("decline button not rendered yet");
		return button;
	});
	declineButton.click();

	await vi.waitFor(() => {
		expect(sharing.declineInvite).toHaveBeenCalledTimes(1);
		const link = app.shadowRoot?.querySelector("planu-inbox-link");
		expect(link?.querySelector(".count")).toBeNull();
		expect(triggerMarks(trigger as Element)).toHaveLength(0);
		expect(inboxPage.textContent ?? "").toContain("No pending invitations");
	});
});
