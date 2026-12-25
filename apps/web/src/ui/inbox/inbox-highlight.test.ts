import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./inbox-page.js";
import "../sharing/invitations-inbox.js";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

const USER: SessionUser = {
	uid: "MARKER_UID_HU958",
	email: "marker@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const MISSING_INVITE_PATTERN = /invitation/i;
const NOT_PENDING_PATTERN =
	/(no longer|not pending|not available|unavailable|already|answered|decided|expired|gone|removed|withdrawn)/i;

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

function fakeSharing(initial?: ReceivedInvite[]) {
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			if (initial !== undefined) next(initial);
			return () => {};
		},
	);
	return {
		port: {
			watchReceivedInvites,
			acceptInvite: vi.fn(async () => {}),
			declineInvite: vi.fn(async () => {}),
		} as unknown as SharingPort,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

async function mountInbox(path: string, sharing: SharingPort) {
	window.history.pushState({}, "", path);
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);

	const page = document.createElement("planu-inbox-page") as PlanuInboxPage;
	host.append(page);
	await page.updateComplete;
	const list = page.querySelector(
		"planu-invitations-inbox",
	) as PlanuInvitationsInbox;
	await list.updateComplete;
	await page.updateComplete;
	return { host, page, list };
}

function inviteItem(
	list: PlanuInvitationsInbox,
	id: string,
): HTMLLIElement | null {
	return (
		list.shadowRoot?.querySelector<HTMLLIElement>(
			`li[data-invite="${CSS.escape(id)}"]`,
		) ?? null
	);
}

/** Visible text inside `root`, skipping `<style>`, `aria-hidden="true"` and `.wa-visually-hidden`. */
function visibleText(root: Node): string {
	const parts: string[] = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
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

/** Accessible text inside `root`, skipping `<style>` and `aria-hidden="true"`. */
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

/** Combined text of every live region in the inbox page and its list shadow root. */
function liveRegionText(
	page: PlanuInboxPage,
	list: PlanuInvitationsInbox,
): string {
	const selector =
		'[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]';
	const regions = [
		...page.querySelectorAll(selector),
		...(list.shadowRoot?.querySelectorAll(selector) ?? []),
	];
	return regions
		.map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "")
		.filter(Boolean)
		.join(" ");
}

/** Visible notice text outside the heading, empty-state block and invitation items. */
function visibleNoticeText(
	page: PlanuInboxPage,
	list: PlanuInvitationsInbox,
): string {
	const collect = (root: ParentNode, skipSelector: string): string[] => {
		const out: string[] = [];
		for (const child of root.children) {
			if (child.tagName === "STYLE" || child.matches(skipSelector)) continue;
			if (child.tagName === "PLANU-INVITATIONS-INBOX") continue;
			if (child.matches("section")) {
				out.push(...collect(child, skipSelector));
				continue;
			}
			const text = visibleText(child);
			if (text) out.push(text);
		}
		return out;
	};
	const pageNotices = collect(page, "h2, .empty");
	const listNotices = list.shadowRoot ? collect(list.shadowRoot, "ul") : [];
	return [...pageNotices, ...listNotices].join(" ").trim();
}

/** Whether `item` or any element inside it carries a non-false `aria-current`. */
function hasAriaCurrent(item: Element): boolean {
	const values = [
		item.getAttribute("aria-current"),
		...[...item.querySelectorAll("[aria-current]")].map((el) =>
			el.getAttribute("aria-current"),
		),
	];
	return values.some((v) => v !== null && v !== "" && v !== "false");
}

function visibleElementCount(root: Element): number {
	return [...root.querySelectorAll("*")].filter((el) => {
		if (el.tagName === "STYLE" || el.classList.contains("wa-visually-hidden")) {
			return false;
		}
		const box = el.getBoundingClientRect();
		return box.width > 0 && box.height > 0;
	}).length;
}

function nonColorStyleSignature(el: Element | null | undefined): string {
	if (!el) return "";
	const style = getComputedStyle(el);
	const before = getComputedStyle(el, "::before");
	const after = getComputedStyle(el, "::after");
	return JSON.stringify({
		bt: style.borderTopWidth,
		br: style.borderRightWidth,
		bb: style.borderBottomWidth,
		bl: style.borderLeftWidth,
		bts: style.borderTopStyle,
		brs: style.borderRightStyle,
		bbs: style.borderBottomStyle,
		bls: style.borderLeftStyle,
		ow: style.outlineStyle === "none" ? "0px" : style.outlineWidth,
		os: style.outlineStyle,
		beforeContent: before.content,
		beforeBorder: before.borderLeftWidth,
		afterContent: after.content,
		afterBorder: after.borderLeftWidth,
	});
}

function calloutParts(item: Element): (Element | null | undefined)[] {
	const callout = item.querySelector("wa-callout");
	const base = callout?.shadowRoot?.querySelector('[part="base"]');
	return [item, callout, base];
}

/**
 * Checks whether `target` differs visually from an identical-shape `sibling`
 * without relying on color alone: extra visible label/badge/icon OR a
 * different border/outline/marker geometry.
 */
function hasNonColorVisualCue(
	target: Element,
	targetTitle: string,
	sibling: Element,
	siblingTitle: string,
): boolean {
	const normTarget = visibleText(target).replaceAll(targetTitle, "<TITLE>");
	const normSibling = visibleText(sibling).replaceAll(siblingTitle, "<TITLE>");
	if (normTarget !== normSibling) return true;
	if (visibleElementCount(target) > visibleElementCount(sibling)) return true;

	const targetParts = calloutParts(target);
	const siblingParts = calloutParts(sibling);
	return targetParts.some(
		(part, i) =>
			nonColorStyleSignature(part) !== nonColorStyleSignature(siblingParts[i]),
	);
}

/**
 * Checks whether `target` exposes semantic highlight info to assistive tech
 * compared to an identical-shape `sibling`.
 */
function hasAccessibleHighlightSemantics(
	target: Element,
	targetTitle: string,
	sibling: Element,
	siblingTitle: string,
): boolean {
	if (hasAriaCurrent(target) && !hasAriaCurrent(sibling)) return true;
	for (const attr of ["aria-label", "aria-labelledby", "aria-describedby"]) {
		if (target.hasAttribute(attr) && !sibling.hasAttribute(attr)) return true;
	}
	const normTarget = accessibleText(target).replaceAll(targetTitle, "<TITLE>");
	const normSibling = accessibleText(sibling).replaceAll(
		siblingTitle,
		"<TITLE>",
	);
	return normTarget !== normSibling;
}

const originalUrl = window.location.href;
const nativeScrollIntoView = HTMLElement.prototype.scrollIntoView;
let scrolledElements: HTMLElement[] = [];

beforeEach(() => {
	scrolledElements = [];
	vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(
		function (this: HTMLElement, ...args) {
			scrolledElements.push(this);
			nativeScrollIntoView.apply(this, args);
		},
	);
});

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	window.history.replaceState({}, "", originalUrl);
});

test("opening /app/inbox?invite=<id> highlights, scrolls into view and focuses that invitation", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_1", "Cena"),
		makeInvite("MARKER_INV_2", "Viaje"),
		makeInvite("MARKER_INV_3", "Feria"),
	]);
	const { list } = await mountInbox(
		"/app/inbox?invite=MARKER_INV_2",
		sharing.port,
	);

	const first = inviteItem(list, "MARKER_INV_1");
	const target = inviteItem(list, "MARKER_INV_2");
	const third = inviteItem(list, "MARKER_INV_3");
	expect(first).not.toBeNull();
	expect(target).not.toBeNull();
	expect(third).not.toBeNull();

	await vi.waitFor(() => {
		const active = list.shadowRoot?.activeElement;
		expect(active).not.toBeNull();
		expect(target?.contains(active as Node)).toBe(true);
	});

	expect(scrolledElements.some((el) => target?.contains(el))).toBe(true);
	expect(scrolledElements.some((el) => first?.contains(el))).toBe(false);
	expect(scrolledElements.some((el) => third?.contains(el))).toBe(false);
	expect(
		hasAccessibleHighlightSemantics(
			target as Element,
			"Viaje",
			first as Element,
			"Cena",
		),
	).toBe(true);
	expect(
		hasAccessibleHighlightSemantics(
			third as Element,
			"Feria",
			first as Element,
			"Cena",
		),
	).toBe(false);
});

test("highlights, scrolls and focuses once invitations arrive asynchronously without false missing notice while loading", async () => {
	const sharing = fakeSharing();
	const { page, list } = await mountInbox(
		"/app/inbox?invite=MARKER_INV_2",
		sharing.port,
	);

	expect(page.querySelector("section")?.getAttribute("aria-busy")).toBe("true");
	expect(visibleNoticeText(page, list)).toBe("");
	expect(liveRegionText(page, list)).toBe("");

	sharing.push([
		makeInvite("MARKER_INV_1", "Cena"),
		makeInvite("MARKER_INV_2", "Viaje"),
	]);
	await list.updateComplete;
	await page.updateComplete;

	const target = inviteItem(list, "MARKER_INV_2");
	expect(target).not.toBeNull();
	await vi.waitFor(() => {
		const active = list.shadowRoot?.activeElement;
		expect(active).not.toBeNull();
		expect(target?.contains(active as Node)).toBe(true);
	});

	expect(scrolledElements.some((el) => target?.contains(el))).toBe(true);
	expect(visibleNoticeText(page, list)).not.toMatch(NOT_PENDING_PATTERN);
});

test("the highlight does not rely on color alone, announces to screen readers and passes axe", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_1", "Cena"),
		makeInvite("MARKER_INV_2", "Viaje"),
	]);
	const { host, page, list } = await mountInbox(
		"/app/inbox?invite=MARKER_INV_2",
		sharing.port,
	);

	const sibling = inviteItem(list, "MARKER_INV_1");
	const target = inviteItem(list, "MARKER_INV_2");
	expect(sibling).not.toBeNull();
	expect(target).not.toBeNull();

	await vi.waitFor(() => {
		expect(liveRegionText(page, list)).not.toBe("");
	});

	// Blur focus so the check proves the highlight itself — not a transient focus ring — is non-color.
	(list.shadowRoot?.activeElement as HTMLElement | null)?.blur();
	await list.updateComplete;

	expect(
		hasNonColorVisualCue(
			target as Element,
			"Viaje",
			sibling as Element,
			"Cena",
		),
	).toBe(true);
	expect(
		hasAccessibleHighlightSemantics(
			target as Element,
			"Viaje",
			sibling as Element,
			"Cena",
		),
	).toBe(true);

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("when the targeted invitation is no longer pending and others wait, the inbox says so", async () => {
	const sharing = fakeSharing([
		makeInvite("MARKER_INV_1", "Cena"),
		makeInvite("MARKER_INV_2", "Viaje"),
	]);
	const { host, page, list } = await mountInbox(
		"/app/inbox?invite=MARKER_INV_GONE",
		sharing.port,
	);

	await vi.waitFor(() => {
		expect(page.querySelector("section")?.getAttribute("aria-busy")).toBe(
			"false",
		);
	});

	const first = inviteItem(list, "MARKER_INV_1");
	const second = inviteItem(list, "MARKER_INV_2");
	expect(first).not.toBeNull();
	expect(second).not.toBeNull();
	expect(hasAriaCurrent(first as Element)).toBe(false);
	expect(hasAriaCurrent(second as Element)).toBe(false);
	expect(scrolledElements.some((el) => first?.contains(el))).toBe(false);
	expect(scrolledElements.some((el) => second?.contains(el))).toBe(false);

	const notice = visibleNoticeText(page, list);
	const announcement = liveRegionText(page, list);
	expect(notice).toMatch(MISSING_INVITE_PATTERN);
	expect(notice).toMatch(NOT_PENDING_PATTERN);
	expect(announcement).toMatch(MISSING_INVITE_PATTERN);
	expect(announcement).toMatch(NOT_PENDING_PATTERN);
	expect(page.textContent).not.toContain("No pending invitations");

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("when the targeted invitation is no longer pending and the inbox is empty, the inbox still says so", async () => {
	const sharing = fakeSharing([]);
	const { host, page, list } = await mountInbox(
		"/app/inbox?invite=MARKER_INV_GONE",
		sharing.port,
	);

	await vi.waitFor(() => {
		expect(page.querySelector("section")?.getAttribute("aria-busy")).toBe(
			"false",
		);
	});

	const notice = visibleNoticeText(page, list);
	const announcement = liveRegionText(page, list);
	expect(notice).toMatch(MISSING_INVITE_PATTERN);
	expect(notice).toMatch(NOT_PENDING_PATTERN);
	expect(announcement).toMatch(MISSING_INVITE_PATTERN);
	expect(announcement).toMatch(NOT_PENDING_PATTERN);

	const { violations } = await axe.run(host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(violations.map(({ id }) => id)).toEqual([]);
});

test("without an invitation identifier (or with a blank one), the inbox opens as before", async () => {
	for (const path of ["/app/inbox", "/app/inbox?invite="]) {
		scrolledElements = [];
		const sharing = fakeSharing([
			makeInvite("MARKER_INV_1", "Cena"),
			makeInvite("MARKER_INV_2", "Viaje"),
		]);
		const { host, page, list } = await mountInbox(path, sharing.port);

		const first = inviteItem(list, "MARKER_INV_1");
		const second = inviteItem(list, "MARKER_INV_2");
		expect(first, path).not.toBeNull();
		expect(second, path).not.toBeNull();
		expect(document.activeElement, path).toBe(page.querySelector("h2"));
		expect(list.shadowRoot?.activeElement, path).toBeNull();
		expect(
			scrolledElements.some((el) => list.shadowRoot?.contains(el)),
			path,
		).toBe(false);
		expect(
			hasNonColorVisualCue(
				first as Element,
				"Cena",
				second as Element,
				"Viaje",
			),
			path,
		).toBe(false);
		expect(visibleNoticeText(page, list), path).toBe("");
		expect(liveRegionText(page, list), path).toBe("");

		host.remove();
	}
});
