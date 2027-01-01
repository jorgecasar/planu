import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./inbox-page.js";
import "../sharing/invitations-inbox.js";

import { ContextProvider } from "@lit/context";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type ReceivedInvite,
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import { initLocale } from "../../i18n/localization.js";
import type { PlanuInvitationsInbox } from "../sharing/invitations-inbox.js";
import type { PlanuInboxPage } from "./inbox-page.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const originalUrl = window.location.href;

const USER: SessionUser = {
	uid: "MARKER_UID_HU959_I18N",
	email: "marker-i18n@example.invalid",
	displayName: "Bea",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

type DatedInvite = ReceivedInvite & { createdAt?: Date | null };

/** Strictly English UI terms that must not leak into the Spanish inbox. */
const ENGLISH_UI_LEAK =
	/\b(inbox|pending|invitations?|invited|someone|accept|decline|no date|when|where|viewer|view only|can view|can edit|read only)\b/i;

const SPANISH_VIEWER_PATTERN = /\b(ver|lectura|lector|lectora)\b/i;
const SPANISH_EDITOR_PATTERN = /\b(editar|editor|editora|edición)\b/i;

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

async function snapshotInbox(invites: ReceivedInvite[]) {
	window.history.pushState({}, "", "/app/inbox");
	const sharing = {
		watchReceivedInvites: (
			_uid: string,
			next: (rows: ReceivedInvite[]) => void,
		) => {
			next(invites);
			return () => {};
		},
		acceptInvite: async () => {},
		declineInvite: async () => {},
	} as unknown as SharingPort;

	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, { context: sharingContext, initialValue: sharing });
	document.body.append(host);

	try {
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

		const items = [
			...(list.shadowRoot?.querySelectorAll<HTMLLIElement>("li") ?? []),
		];
		return {
			heading: inboxPage.querySelector("h2")?.textContent?.trim() ?? "",
			headerAccessible: accessibleText(
				inboxPage,
				"planu-invitations-inbox, .empty",
			),
			headerVisible: visibleText(inboxPage, "planu-invitations-inbox, .empty"),
			emptyText: visibleText(
				inboxPage.querySelector(".empty") ?? document.createElement("div"),
			),
			items: items.map((li) => ({
				id: li.dataset["invite"] ?? "",
				content: visibleText(li, "wa-button"),
				buttons: [...li.querySelectorAll("wa-button")].map(
					(b) => b.textContent?.trim() ?? "",
				),
			})),
		};
	} finally {
		host.remove();
	}
}

afterEach(() => {
	document.body.replaceChildren();
	window.history.replaceState({}, "", originalUrl);
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("all inbox headings, pending counts, invitation details, actions and empty state are translated to Spanish", async () => {
	const twoInvites = [
		makeInvite("MARKER_I18N_ED", "Cabalgata de Reyes", {
			invitedByName: "Ana",
			role: "editor",
			eventLocation: "Plaza Mayor",
			createdAt: new Date(2027, 0, 2, 10, 0),
		}),
		makeInvite("MARKER_I18N_VW", "Cena informal", {
			invitedByName: "",
			role: "viewer",
			eventStartDate: null,
			eventEndDate: null,
			createdAt: new Date(2027, 0, 1, 10, 0),
		}),
	];
	const oneInvite = [twoInvites[0] as ReceivedInvite];

	const enTwo = await snapshotInbox(twoInvites);
	const enOne = await snapshotInbox(oneInvite);
	const enEmpty = await snapshotInbox([]);

	// Confirm the English baseline shows counts before switching locales.
	expect(enTwo.heading).toContain("Inbox");
	expect(enTwo.headerAccessible).toMatch(/\b2\b/);
	expect(enOne.headerAccessible).toMatch(/\b1\b/);
	expect(enEmpty.emptyText).toContain("No pending invitations");

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const esTwo = await snapshotInbox(twoInvites);
	const esOne = await snapshotInbox(oneInvite);
	const esEmpty = await snapshotInbox([]);

	// Heading and pending counts (plural and singular) are translated.
	expect(esTwo.heading).toContain("Bandeja");
	expect(esTwo.heading).not.toContain("Bandeja de entrada");
	expect(esTwo.headerAccessible).toMatch(/\b2\b/);
	expect(esTwo.headerAccessible).not.toBe(enTwo.headerAccessible);
	expect(esTwo.headerAccessible).not.toMatch(ENGLISH_UI_LEAK);

	expect(esOne.headerAccessible).toMatch(/\b1\b/);
	expect(esOne.headerAccessible).not.toBe(enOne.headerAccessible);
	expect(esOne.headerAccessible).not.toMatch(ENGLISH_UI_LEAK);

	// Invitation cards translate inviter text, fallback, permissions, undated copy and actions.
	expect(esTwo.items).toHaveLength(2);
	const [esEditor, esViewer] = esTwo.items as [
		(typeof esTwo.items)[0],
		(typeof esTwo.items)[0],
	];
	const [enEditor, enViewer] = enTwo.items as [
		(typeof enTwo.items)[0],
		(typeof enTwo.items)[0],
	];

	expect(esEditor.buttons).toEqual(["Aceptar", "Rechazar"]);
	expect(esViewer.buttons).toEqual(["Aceptar", "Rechazar"]);

	expect(esEditor.content).toContain("Cabalgata de Reyes");
	expect(esEditor.content).toContain("Ana");
	expect(esEditor.content).toContain("Plaza Mayor");
	expect(esEditor.content).toMatch(SPANISH_EDITOR_PATTERN);
	expect(esEditor.content).not.toBe(enEditor.content);
	expect(esEditor.content).not.toMatch(ENGLISH_UI_LEAK);

	expect(esViewer.content).toContain("Cena informal");
	expect(esViewer.content).toContain("Alguien");
	expect(esViewer.content).toContain("Sin fecha todavía");
	expect(esViewer.content).toMatch(SPANISH_VIEWER_PATTERN);
	expect(esViewer.content).not.toBe(enViewer.content);
	expect(esViewer.content).not.toMatch(ENGLISH_UI_LEAK);

	// Empty state is translated without English leakage.
	expect(esEmpty.emptyText).toContain("No hay invitaciones pendientes");
	expect(esEmpty.emptyText).not.toBe(enEmpty.emptyText);
	expect(esEmpty.emptyText).not.toMatch(ENGLISH_UI_LEAK);
});
