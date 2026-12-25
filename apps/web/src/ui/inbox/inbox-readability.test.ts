import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import "./inbox-page.js";
import "../sharing/invitations-inbox.js";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { page as browserPage } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { PlanuInvitationsInbox } from "../sharing/invitations-inbox.js";
import type { PlanuInboxPage } from "./inbox-page.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const { innerWidth, innerHeight } = window;
const originalUrl = window.location.href;

const USER: SessionUser = {
	uid: "MARKER_UID_HU959",
	email: "marker-hu959@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

type DatedInvite = ReceivedInvite & { createdAt?: Date | null };

const EDITOR_ROLE_PATTERN = /\b(edit|editor)\b/i;
const VIEWER_ROLE_PATTERN = /\b(view|viewer|see|read)\b/i;
const COUNT_WORD_PATTERN = /\b(pending|invitations?)\b/i;

function makeInvite(
	id: string,
	eventTitle: string,
	overrides: Partial<DatedInvite> = {},
): ReceivedInvite {
	return {
		id,
		eventId: `event-${id}`,
		eventTitle,
		inviteeUid: USER.uid,
		invitedByName: "Ana",
		role: "viewer",
		...overrides,
	} as ReceivedInvite;
}

function fakeSharing(initial?: ReceivedInvite[]) {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			if (initial !== undefined) next(initial);
			return () => {};
		},
	);
	const acceptInvite = vi.fn(async () => {});
	const declineInvite = vi.fn(async () => {});
	return {
		port: {
			watchReceivedInvites,
			acceptInvite,
			declineInvite,
		} as unknown as SharingPort,
		acceptInvite,
		declineInvite,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

async function mountInbox(sharing: SharingPort) {
	window.history.pushState({}, "", "/app/inbox");
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);

	const inboxPage = document.createElement(
		"planu-inbox-page",
	) as PlanuInboxPage;
	host.append(inboxPage);
	await inboxPage.updateComplete;
	const list = inboxPage.querySelector(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	await list.updateComplete;
	await inboxPage.updateComplete;
	return { host, inboxPage, list };
}

function inviteItems(list: PlanuInvitationsInbox): HTMLLIElement[] {
	return [...(list.shadowRoot?.querySelectorAll<HTMLLIElement>("li") ?? [])];
}

/** Visible text inside `root`, skipping `<style>`, hidden nodes and optionally a selector. */
function visibleText(root: Node, skipSelector = ""): string {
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
			el.classList.contains("wa-visually-hidden") ||
			(skipSelector && el.matches(skipSelector))
		) {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Accessible text inside `root`, skipping `<style>`, `aria-hidden="true"` and an optional selector. */
function accessibleText(root: Node, skipSelector = ""): string {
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
			(skipSelector && el.matches(skipSelector))
		) {
			return;
		}
		for (const child of el.childNodes) walk(child);
	};
	walk(root);
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Deepest visible element inside `item` (excluding headings and buttons) whose text includes `needle`. */
function detailElementContaining(
	item: Element,
	needle: string,
): Element | null {
	const candidates = [...item.querySelectorAll("*")].filter((el) => {
		if (
			el.tagName === "STYLE" ||
			el.tagName === "WA-BUTTON" ||
			/^H[1-6]$/.test(el.tagName) ||
			el.closest("wa-button") ||
			el.classList.contains("wa-visually-hidden")
		) {
			return false;
		}
		return el.textContent?.includes(needle) ?? false;
	});
	// Pick the innermost matching element so its font size reflects the detail text itself.
	return (
		candidates.find(
			(el) => !candidates.some((other) => other !== el && el.contains(other)),
		) ?? null
	);
}

/** Extracts title, inviter, permission, date and location offsets inside an invitation's content. */
function fieldOrder(
	item: Element,
	title: string,
	inviter: string,
	permission: RegExp,
	dateSnippet: string,
	location?: string,
) {
	const content = visibleText(item, "wa-button");
	const titleIdx = content.indexOf(title);
	const inviterIdx =
		titleIdx >= 0 ? content.indexOf(inviter, titleIdx + title.length) : -1;
	const afterInviter =
		inviterIdx >= 0 ? content.slice(inviterIdx + inviter.length) : "";
	const permMatch = afterInviter.match(permission);
	const permIdx =
		permMatch?.index !== undefined
			? inviterIdx + inviter.length + permMatch.index
			: -1;
	const dateIdx = permIdx >= 0 ? content.indexOf(dateSnippet, permIdx) : -1;
	const locationIdx =
		location && dateIdx >= 0 ? content.indexOf(location, dateIdx) : -1;
	return { content, titleIdx, inviterIdx, permIdx, dateIdx, locationIdx };
}

/** Whether `item` or its card/callout wrapper draws a visible surface, border or shadow boundary. */
function hasDistinctSurfaceOrBorder(item: Element, pageBg: string): boolean {
	const card = item.querySelector("wa-card, wa-callout, article");
	const shadowBase = card?.shadowRoot?.querySelector('[part="base"]');
	const targets = [item, card, shadowBase].filter((el): el is Element =>
		Boolean(el),
	);
	return targets.some((el) => {
		const style = getComputedStyle(el);
		const hasBorder =
			(Number.parseFloat(style.borderTopWidth) > 0 &&
				style.borderTopStyle !== "none") ||
			(Number.parseFloat(style.borderBottomWidth) > 0 &&
				style.borderBottomStyle !== "none");
		const hasShadow = style.boxShadow !== "none" && style.boxShadow !== "";
		const hasSurface =
			style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
			style.backgroundColor !== "transparent" &&
			style.backgroundColor !== pageBg;
		return hasBorder || hasShadow || hasSurface;
	});
}

function buttonFor(
	item: Element,
	label: "Accept" | "Decline",
): HTMLElement | null {
	return (
		[...item.querySelectorAll<HTMLElement>("wa-button")].find(
			(b) => b.textContent?.trim() === label,
		) ?? null
	);
}

function focusedInvite(list: PlanuInvitationsInbox): string {
	const active = list.shadowRoot?.activeElement;
	const item = active?.closest("li");
	return `${item?.dataset["invite"] ?? ""}:${active?.textContent?.trim() ?? ""}`;
}

afterEach(async () => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	document.documentElement.classList.remove("wa-dark");
	document.documentElement.classList.add("wa-light");
	window.history.replaceState({}, "", originalUrl);
	await browserPage.viewport(innerWidth, innerHeight);
});

// ── Criterion 1: event title prominent first, then inviter, permission, date, location ──

test("each invitation highlights the event title first, then shows who invites, the permission, the date and the location", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_EDITOR", "Cabalgata de Reyes", {
			invitedByName: "Ana",
			role: "editor",
			eventStartDate: new Date(2027, 0, 5, 18, 0),
			eventEndDate: new Date(2027, 0, 5, 21, 0),
			eventAllDay: false,
			eventLocation: "Plaza Mayor",
			createdAt: new Date(2027, 0, 2, 10, 0),
		}),
		makeInvite("MARKER_INV_VIEWER", "Concierto de verano", {
			invitedByName: "Carlos",
			role: "viewer",
			eventStartDate: new Date(2027, 6, 14),
			eventEndDate: new Date(2027, 6, 14),
			eventAllDay: true,
			eventLocation: "Parque del Retiro",
			createdAt: new Date(2027, 0, 1, 10, 0),
		}),
	]);
	const { list } = await mountInbox(sharing.port);
	const items = inviteItems(list);
	expect(items).toHaveLength(2);

	const [editorItem, viewerItem] = items as [HTMLLIElement, HTMLLIElement];

	const editorHeading = editorItem.querySelector("h3");
	expect(editorHeading?.textContent?.trim()).toBe("Cabalgata de Reyes");
	const editorMeta = detailElementContaining(editorItem, "Plaza Mayor");
	expect(editorMeta).not.toBeNull();
	const editorTitleStyle = getComputedStyle(editorHeading as Element);
	const editorMetaStyle = getComputedStyle(editorMeta as Element);
	expect(Number.parseFloat(editorTitleStyle.fontSize)).toBeGreaterThan(
		Number.parseFloat(editorMetaStyle.fontSize),
	);
	expect(
		Number.parseInt(editorTitleStyle.fontWeight, 10),
	).toBeGreaterThanOrEqual(600);

	const editorOrder = fieldOrder(
		editorItem,
		"Cabalgata de Reyes",
		"Ana",
		EDITOR_ROLE_PATTERN,
		"Jan 5, 2027",
		"Plaza Mayor",
	);
	expect(editorOrder.titleIdx).toBeGreaterThanOrEqual(0);
	expect(editorOrder.inviterIdx).toBeGreaterThan(editorOrder.titleIdx);
	expect(editorOrder.permIdx).toBeGreaterThan(editorOrder.inviterIdx);
	expect(editorOrder.dateIdx).toBeGreaterThan(editorOrder.permIdx);
	expect(editorOrder.locationIdx).toBeGreaterThan(editorOrder.dateIdx);
	expect(editorOrder.content).toContain("6:00");
	expect(editorOrder.content).not.toMatch(VIEWER_ROLE_PATTERN);

	const editorTitleBox = (editorHeading as Element).getBoundingClientRect();
	const editorLocationBox = (editorMeta as Element).getBoundingClientRect();
	expect(editorTitleBox.top).toBeLessThan(editorLocationBox.top);

	const viewerHeading = viewerItem.querySelector("h3");
	expect(viewerHeading?.textContent?.trim()).toBe("Concierto de verano");
	const viewerOrder = fieldOrder(
		viewerItem,
		"Concierto de verano",
		"Carlos",
		VIEWER_ROLE_PATTERN,
		"Jul 14, 2027",
		"Parque del Retiro",
	);
	expect(viewerOrder.titleIdx).toBeGreaterThanOrEqual(0);
	expect(viewerOrder.inviterIdx).toBeGreaterThan(viewerOrder.titleIdx);
	expect(viewerOrder.permIdx).toBeGreaterThan(viewerOrder.inviterIdx);
	expect(viewerOrder.dateIdx).toBeGreaterThan(viewerOrder.permIdx);
	expect(viewerOrder.locationIdx).toBeGreaterThan(viewerOrder.dateIdx);
	expect(viewerOrder.content).not.toMatch(EDITOR_ROLE_PATTERN);
});

test("missing inviter, date and location keep the same hierarchy without inventing a place", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_FALLBACK", "Cena informal", {
			invitedByName: "",
			role: "viewer",
			eventStartDate: null,
			eventEndDate: null,
		}),
	]);
	const { list } = await mountInbox(sharing.port);
	const [item] = inviteItems(list);
	expect(item).toBeDefined();

	expect(item?.querySelector("h3")?.textContent?.trim()).toBe("Cena informal");
	const order = fieldOrder(
		item as Element,
		"Cena informal",
		"Someone",
		VIEWER_ROLE_PATTERN,
		"No date yet",
	);
	expect(order.titleIdx).toBeGreaterThanOrEqual(0);
	expect(order.inviterIdx).toBeGreaterThan(order.titleIdx);
	expect(order.permIdx).toBeGreaterThan(order.inviterIdx);
	expect(order.dateIdx).toBeGreaterThan(order.permIdx);
	expect(order.content).not.toContain("Where");
});

// ── Criterion 2: clear visual separation between items, most recent first ──

test("invitations are listed with the most recent first and undated ones after dated ones", async () => {
	const oldInvite = makeInvite("MARKER_INV_OLD", "Evento antiguo", {
		createdAt: new Date(2027, 0, 1, 9, 0),
	});
	const undatedInvite = makeInvite("MARKER_INV_NONE", "Evento sin marca");
	const newestInvite = makeInvite("MARKER_INV_NEW", "Evento reciente", {
		createdAt: new Date(2027, 0, 3, 18, 30),
	});
	const middleInvite = makeInvite("MARKER_INV_MID", "Evento intermedio", {
		createdAt: new Date(2027, 0, 2, 12, 0),
	});

	const sharing = fakeSharing([
		oldInvite,
		undatedInvite,
		newestInvite,
		middleInvite,
	]);
	const { list } = await mountInbox(sharing.port);

	const items = inviteItems(list);
	expect(items.map((li) => li.dataset["invite"])).toEqual([
		"MARKER_INV_NEW",
		"MARKER_INV_MID",
		"MARKER_INV_OLD",
		"MARKER_INV_NONE",
	]);
	expect(
		items.map((li) => li.querySelector("h3")?.textContent?.trim()),
	).toEqual([
		"Evento reciente",
		"Evento intermedio",
		"Evento antiguo",
		"Evento sin marca",
	]);

	// A newer invitation arriving live moves straight to the top.
	const latestInvite = makeInvite("MARKER_INV_LATEST", "Plan de última hora", {
		createdAt: new Date(2027, 0, 4, 8, 0),
	});
	sharing.push([
		oldInvite,
		undatedInvite,
		newestInvite,
		middleInvite,
		latestInvite,
	]);
	await list.updateComplete;

	expect(inviteItems(list).map((li) => li.dataset["invite"])).toEqual([
		"MARKER_INV_LATEST",
		"MARKER_INV_NEW",
		"MARKER_INV_MID",
		"MARKER_INV_OLD",
		"MARKER_INV_NONE",
	]);
});

test("each invitation has a clear visual boundary and spacing separating it from the next", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_1", "Primera cita", {
			eventLocation: "Café Central",
			createdAt: new Date(2027, 0, 3, 12, 0),
		}),
		makeInvite("MARKER_INV_2", "Segunda cita", {
			role: "editor",
			eventLocation: "Teatro Real",
			createdAt: new Date(2027, 0, 2, 12, 0),
		}),
		makeInvite("MARKER_INV_3", "Tercera cita", {
			createdAt: new Date(2027, 0, 1, 12, 0),
		}),
	]);
	const { list } = await mountInbox(sharing.port);
	const items = inviteItems(list);
	expect(items).toHaveLength(3);

	const pageBg = getComputedStyle(document.body).backgroundColor;
	for (const item of items) {
		expect(hasDistinctSurfaceOrBorder(item, pageBg)).toBe(true);
	}

	const rects = items.map((item) => item.getBoundingClientRect());
	const firstRect = rects[0] as DOMRect;
	const secondRect = rects[1] as DOMRect;
	const thirdRect = rects[2] as DOMRect;
	expect(secondRect.top - firstRect.bottom).toBeGreaterThanOrEqual(8);
	expect(thirdRect.top - secondRect.bottom).toBeGreaterThanOrEqual(8);

	const firstAction = buttonFor(items[0] as Element, "Accept");
	const secondHeading = items[1]?.querySelector("h3");
	expect(firstAction).not.toBeNull();
	expect(secondHeading).not.toBeNull();
	expect((firstAction as Element).getBoundingClientRect().bottom).toBeLessThan(
		(secondHeading as Element).getBoundingClientRect().top,
	);
});

// ── Criterion 3: inbox shows pending count and has an empty state ──

test("the inbox displays how many invitations are pending (singular and plural) and transitions to an empty state", async () => {
	const sharing = fakeSharing();
	const { inboxPage, list } = await mountInbox(sharing.port);

	// While loading, neither a fake count nor the empty state appears.
	expect(inboxPage.querySelector("section")?.getAttribute("aria-busy")).toBe(
		"true",
	);
	const loadingHeader = visibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	expect(loadingHeader).not.toMatch(/\b\d+\b/);
	expect(visibleText(inboxPage)).not.toContain("No pending invitations");

	// Two pending invitations.
	const inv1 = makeInvite("MARKER_INV_1", "Cena", {
		createdAt: new Date(2027, 0, 2, 12, 0),
	});
	const inv2 = makeInvite("MARKER_INV_2", "Viaje", {
		createdAt: new Date(2027, 0, 1, 12, 0),
	});
	sharing.push([inv1, inv2]);
	await list.updateComplete;
	await inboxPage.updateComplete;

	expect(inboxPage.querySelector("section")?.getAttribute("aria-busy")).toBe(
		"false",
	);
	const visibleForTwo = visibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	const accessibleForTwo = accessibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	expect(visibleForTwo).toMatch(/\b2\b/);
	expect(accessibleForTwo).toMatch(/\b2\b/);
	expect(accessibleForTwo).toMatch(COUNT_WORD_PATTERN);
	expect(visibleText(inboxPage)).not.toContain("No pending invitations");

	// Drops to one pending invitation (singular, no "1 pending invitations").
	sharing.push([inv2]);
	await list.updateComplete;
	await inboxPage.updateComplete;

	const visibleForOne = visibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	const accessibleForOne = accessibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	expect(visibleForOne).toMatch(/\b1\b/);
	expect(visibleForOne).not.toMatch(/\b2\b/);
	expect(accessibleForOne).toMatch(/\b1\b/);
	expect(accessibleForOne).toMatch(COUNT_WORD_PATTERN);
	expect(accessibleForOne).not.toMatch(/\b1\s+(pending\s+)?invitations\b/i);

	// Drops to zero: shows empty state and no pending count remains.
	sharing.push([]);
	await list.updateComplete;
	await inboxPage.updateComplete;

	const headerWhenEmpty = visibleText(
		inboxPage,
		"planu-invitations-inbox, .empty",
	);
	expect(headerWhenEmpty).not.toMatch(/\b[1-9]\b/);
	expect(visibleText(inboxPage)).toContain("No pending invitations");
	expect(visibleText(inboxPage)).toContain(
		"When someone invites you to a plan, you can accept or decline it here.",
	);
});

// ── Criterion 4: keyboard accessibility, zero axe violations, mobile usability ──

test("keyboard focus starts on the heading, reaches every action button, and advances in sorted (most recent first) order", async () => {
	const oldInvite = makeInvite("MARKER_INV_OLD", "Evento antiguo", {
		createdAt: new Date(2027, 0, 1, 9, 0),
	});
	const newInvite = makeInvite("MARKER_INV_NEW", "Evento reciente", {
		createdAt: new Date(2027, 0, 3, 9, 0),
	});
	const midInvite = makeInvite("MARKER_INV_MID", "Evento intermedio", {
		createdAt: new Date(2027, 0, 2, 9, 0),
	});

	const sharing = fakeSharing([oldInvite, newInvite, midInvite]);
	const { inboxPage, list } = await mountInbox(sharing.port);

	const heading = inboxPage.querySelector("h2");
	expect(document.activeElement).toBe(heading);

	// Every Accept and Decline button is keyboard-focusable with an enabled native button.
	for (const item of inviteItems(list)) {
		for (const label of ["Accept", "Decline"] as const) {
			const btn = buttonFor(item, label) as
				| (HTMLElement & { updateComplete: Promise<unknown> })
				| null;
			expect(btn).not.toBeNull();
			await btn?.updateComplete;
			expect(btn?.getAttribute("tabindex")).not.toBe("-1");
			const nativeBtn = btn?.shadowRoot?.querySelector("button");
			expect(nativeBtn).not.toBeNull();
			expect(nativeBtn?.disabled).toBe(false);
			btn?.focus();
			expect(list.shadowRoot?.activeElement).toBe(btn);
		}
	}

	// Sorted order is [NEW, MID, OLD]. Answering MID moves focus to OLD (the visual next).
	const midItem = inviteItems(list).find(
		(li) => li.dataset["invite"] === "MARKER_INV_MID",
	);
	expect(midItem).toBeDefined();
	sharing.acceptInvite.mockImplementationOnce(async () => {
		sharing.push([oldInvite, newInvite]);
	});
	buttonFor(midItem as Element, "Accept")?.click();
	await vi.waitFor(() =>
		expect(focusedInvite(list)).toBe("MARKER_INV_OLD:Accept"),
	);

	// Answering OLD (now last) moves focus to NEW (the previous).
	const oldItem = inviteItems(list).find(
		(li) => li.dataset["invite"] === "MARKER_INV_OLD",
	);
	sharing.declineInvite.mockImplementationOnce(async () => {
		sharing.push([newInvite]);
	});
	buttonFor(oldItem as Element, "Decline")?.click();
	await vi.waitFor(() =>
		expect(focusedInvite(list)).toBe("MARKER_INV_NEW:Accept"),
	);

	// Answering NEW (final item) returns focus to the page heading.
	const newItem = inviteItems(list).find(
		(li) => li.dataset["invite"] === "MARKER_INV_NEW",
	);
	sharing.declineInvite.mockImplementationOnce(async () => {
		sharing.push([]);
	});
	buttonFor(newItem as Element, "Decline")?.click();
	await vi.waitFor(() => expect(document.activeElement).toBe(heading));
});

test("has zero axe WCAG 2.1 AA violations with pending invitations in light and dark themes and in the empty state", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_1", "Cabalgata de Reyes", {
			invitedByName: "Ana",
			role: "editor",
			eventStartDate: new Date(2027, 0, 5, 18, 0),
			eventEndDate: new Date(2027, 0, 5, 21, 0),
			eventAllDay: false,
			eventLocation: "Plaza Mayor",
			createdAt: new Date(2027, 0, 2, 10, 0),
		}),
		makeInvite("MARKER_INV_2", "Cena informal", {
			invitedByName: "",
			role: "viewer",
			eventStartDate: null,
			eventEndDate: null,
			createdAt: new Date(2027, 0, 1, 10, 0),
		}),
	]);
	const { host, inboxPage, list } = await mountInbox(sharing.port);

	const lightScan = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(lightScan.violations.map(({ id }) => id)).toEqual([]);

	document.documentElement.classList.remove("wa-light");
	document.documentElement.classList.add("wa-dark");
	await list.updateComplete;
	const darkScan = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(darkScan.violations.map(({ id }) => id)).toEqual([]);

	document.documentElement.classList.remove("wa-dark");
	document.documentElement.classList.add("wa-light");
	sharing.push([]);
	await list.updateComplete;
	await inboxPage.updateComplete;
	const emptyScan = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(emptyScan.violations.map(({ id }) => id)).toEqual([]);
});

test("is usable on a narrow mobile viewport without horizontal overflow, clipped controls or axe violations", async () => {
	const width = 360;
	await browserPage.viewport(width, 740);

	const sharing = fakeSharing([
		makeInvite(
			"MARKER_INV_MOBILE_1",
			"Celebración extraordinaria de aniversario familiar en la montaña",
			{
				invitedByName: "María del Carmen Rodríguez",
				role: "editor",
				eventStartDate: new Date(2027, 4, 15, 19, 30),
				eventEndDate: new Date(2027, 4, 15, 23, 0),
				eventAllDay: false,
				eventLocation:
					"Centro Cultural Internacional de Exposiciones y Congresos, Avenida Principal 1234",
				createdAt: new Date(2027, 0, 2, 10, 0),
			},
		),
		makeInvite("MARKER_INV_MOBILE_2", "Partido del domingo", {
			invitedByName: "Carlos",
			role: "viewer",
			eventStartDate: new Date(2027, 4, 16),
			eventEndDate: new Date(2027, 4, 16),
			eventAllDay: true,
			eventLocation: "Polideportivo Municipal",
			createdAt: new Date(2027, 0, 1, 10, 0),
		}),
	]);
	const { host, list } = await mountInbox(sharing.port);

	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);

	const items = inviteItems(list);
	expect(items).toHaveLength(2);
	for (const item of items) {
		const itemBox = item.getBoundingClientRect();
		expect(itemBox.left).toBeGreaterThanOrEqual(0);
		expect(itemBox.right).toBeLessThanOrEqual(width + 1);

		const title = item.querySelector("h3");
		expect(title).not.toBeNull();
		const titleBox = (title as Element).getBoundingClientRect();
		expect(titleBox.width).toBeGreaterThan(0);
		expect(titleBox.height).toBeGreaterThan(0);
		expect(titleBox.right).toBeLessThanOrEqual(width + 1);

		const accept = buttonFor(item, "Accept");
		const decline = buttonFor(item, "Decline");
		expect(accept).not.toBeNull();
		expect(decline).not.toBeNull();
		const acceptBox = (accept as Element).getBoundingClientRect();
		const declineBox = (decline as Element).getBoundingClientRect();

		for (const box of [acceptBox, declineBox]) {
			expect(box.left).toBeGreaterThanOrEqual(itemBox.left - 1);
			expect(box.right).toBeLessThanOrEqual(width + 1);
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(36);
		}
		const separated =
			acceptBox.right <= declineBox.left + 1 ||
			declineBox.right <= acceptBox.left + 1 ||
			acceptBox.bottom <= declineBox.top + 1 ||
			declineBox.bottom <= acceptBox.top + 1;
		expect(separated).toBe(true);
	}

	const mobileScan = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(mobileScan.violations.map(({ id }) => id)).toEqual([]);
});
