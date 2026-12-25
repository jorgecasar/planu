import { ContextProvider } from "@lit/context";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { Connectivity } from "../../domain/connectivity.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import "./event-groups.js";
import "./event-page.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventGroups } from "./event-groups.js";
import type { PlanuEventPage } from "./event-page.js";

// HU-969: the listing card shows no standalone Edit button at any viewport
// width; Edit lives inside the card menu (including in "Next up"). View-only
// members have no Edit option. The event page keeps its own Edit button.

const { innerWidth, innerHeight } = window;

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(innerWidth, innerHeight);
});

const sessionUser = (uid: string): SessionUser => ({
	uid,
	email: `${uid}@example.com`,
	displayName: uid,
	photoURL: null,
	emailVerified: true,
	provider: "password",
});

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const offline: Connectivity = {
	online: () => false,
	subscribe: () => () => {},
};

const text = (node: Element | null | undefined): string =>
	node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** Standalone Edit button in the card, if rendered. */
function standaloneEditButton(el: PlanuEventCard): HTMLElement | null {
	return (
		[...(el.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? [])].find(
			(button) => /^Edit\b/.test(text(button)),
		) ?? null
	);
}

/** Edit item inside the card's «⋯» dropdown menu, if rendered. */
function menuEditItem(el: PlanuEventCard): HTMLElement | null {
	return (
		[
			...(el.shadowRoot?.querySelectorAll<HTMLElement>(
				"wa-dropdown > wa-dropdown-item",
			) ?? []),
		].find((item) => text(item) === "Edit") ?? null
	);
}

/** Picks a dropdown item the way `wa-dropdown` dispatches selection. */
async function selectMenuItem(
	el: PlanuEventCard,
	item: HTMLElement | null,
): Promise<void> {
	el.shadowRoot
		?.querySelector("wa-dropdown")
		?.dispatchEvent(
			new CustomEvent("wa-select", { detail: { item }, bubbles: true }),
		);
	await el.updateComplete;
}

async function mountCard(
	stored: StoredEvent,
	uid: string | null,
	compact: boolean,
	connectivity?: Connectivity,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
	if (connectivity) el.connectivity = connectivity;
	(el as unknown as { user: unknown }).user = uid ? sessionUser(uid) : null;
	document.body.append(el);
	await el.updateComplete;
	return el;
}

async function mountGroups(
	uid: string,
	sections: PlanuEventGroups["sections"],
): Promise<{ host: HTMLElement; groups: PlanuEventGroups }> {
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: sessionUser(uid),
	});
	const groups = document.createElement(
		"planu-event-groups",
	) as PlanuEventGroups;
	groups.sections = sections;
	host.append(groups);
	document.body.append(host);
	await groups.updateComplete;
	const cards = [
		...(groups.shadowRoot?.querySelectorAll<PlanuEventCard>(
			"planu-event-card",
		) ?? []),
	];
	await Promise.all(cards.map((card) => card.updateComplete));
	return { host, groups };
}

async function mountEventPage(
	stored: StoredEvent,
	uid: string,
): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	(el as unknown as { user: unknown }).user = sessionUser(uid);
	document.body.append(el);
	await el.updateComplete;
	return el;
}

// ── No standalone Edit button at any width; Edit lives in the card menu ──────

test.each([
	["móvil", 390, 844],
	["tableta", 768, 1024],
	["escritorio", 1280, 800],
	["pantalla ancha", 1600, 900],
] as const)(
	"en %s (%ipx), ni la tarjeta compacta ni la completa muestran botón Editar; va en el menú",
	async (_label, width, height) => {
		await page.viewport(width, height);

		const compact = await mountCard(event(), "u1", true);
		expect(standaloneEditButton(compact)).toBeNull();
		expect(text(menuEditItem(compact))).toBe("Edit");
		expect(menuEditItem(compact)?.hasAttribute("slot")).toBe(false);
		compact.remove();

		const full = await mountCard(event(), "u1", false);
		expect(standaloneEditButton(full)).toBeNull();
		expect(text(menuEditItem(full))).toBe("Edit");
		expect(menuEditItem(full)?.hasAttribute("slot")).toBe(false);
		full.remove();
	},
);

test("elegir Editar en el menú abre la edición tanto en tarjeta completa como compacta", async () => {
	await page.viewport(1280, 800);

	for (const compact of [false, true]) {
		const stored = event({ id: compact ? "e-compact" : "e-full" });
		const card = await mountCard(stored, "u1", compact);
		const edits: unknown[] = [];
		card.addEventListener("planu-edit-event", (e) =>
			edits.push((e as CustomEvent).detail),
		);

		const item = menuEditItem(card);
		expect(standaloneEditButton(card)).toBeNull();
		expect(item).not.toBeNull();

		await selectMenuItem(card, item);

		expect(edits).toEqual([stored]);
		card.remove();
	}
});

// ── «Lo próximo» (Next up) inside planu-event-groups ─────────────────────────

test("en «Lo próximo», Editar tampoco tiene botón propio y se abre desde el menú en escritorio y móvil", async () => {
	const nextEvent = event({
		id: "next-1",
		title: "Concierto próximo",
		startDate: new Date(2026, 5, 20),
	});
	const upcomingEvent = event({
		id: "up-1",
		title: "Feria de verano",
		startDate: new Date(2026, 6, 1),
	});

	for (const [width, height] of [
		[1280, 800],
		[390, 844],
	] as const) {
		await page.viewport(width, height);
		const { host, groups } = await mountGroups("u1", {
			next: nextEvent,
			endingSoon: [],
			upcoming: [upcomingEvent],
			undated: [],
			past: [],
		});
		const cards = [
			...(groups.shadowRoot?.querySelectorAll<PlanuEventCard>(
				"planu-event-card",
			) ?? []),
		];
		const nextCard = cards[0];
		const upcomingCard = cards[1];
		expect(nextCard).toBeDefined();
		expect(nextCard?.hasAttribute("compact")).toBe(false);
		expect(upcomingCard?.hasAttribute("compact")).toBe(true);

		expect(nextCard ? standaloneEditButton(nextCard) : undefined).toBeNull();
		expect(text(nextCard ? menuEditItem(nextCard) : null)).toBe("Edit");
		expect(
			upcomingCard ? standaloneEditButton(upcomingCard) : undefined,
		).toBeNull();
		expect(text(upcomingCard ? menuEditItem(upcomingCard) : null)).toBe("Edit");

		const edits: unknown[] = [];
		groups.addEventListener("planu-edit-event", (e) =>
			edits.push((e as CustomEvent).detail),
		);
		if (nextCard) {
			await selectMenuItem(nextCard, menuEditItem(nextCard));
		}
		expect(edits).toEqual([nextEvent]);
		host.remove();
	}
});

// ── Permissions: viewers have no Edit option; editors have Edit in the menu ──

test("quien sólo puede ver no tiene la opción Editar en ningún ancho ni en Lo próximo", async () => {
	const sharedForViewer = event({
		memberIds: ["u1", "u2"],
		roles: { u2: "viewer" },
	});

	for (const [width, height] of [
		[1280, 800],
		[390, 844],
	] as const) {
		await page.viewport(width, height);
		for (const compact of [false, true]) {
			const card = await mountCard(sharedForViewer, "u2", compact);
			expect(standaloneEditButton(card)).toBeNull();
			expect(menuEditItem(card)).toBeNull();
			expect(
				card.shadowRoot?.querySelector('wa-dropdown-item[value="leave"]'),
			).not.toBeNull();
			card.remove();
		}
	}

	const unauthenticated = await mountCard(event(), null, false);
	expect(standaloneEditButton(unauthenticated)).toBeNull();
	expect(menuEditItem(unauthenticated)).toBeNull();
	unauthenticated.remove();
});

test("un invitado editor tiene Editar en el menú de la tarjeta, nunca como botón propio", async () => {
	const sharedForEditor = event({
		memberIds: ["u1", "u2"],
		roles: { u2: "editor" },
	});

	for (const [width, height] of [
		[1280, 800],
		[390, 844],
	] as const) {
		await page.viewport(width, height);
		for (const compact of [false, true]) {
			const card = await mountCard(sharedForEditor, "u2", compact);
			const edits: unknown[] = [];
			card.addEventListener("planu-edit-event", (e) =>
				edits.push((e as CustomEvent).detail),
			);

			const item = menuEditItem(card);
			expect(standaloneEditButton(card)).toBeNull();
			expect(text(item)).toBe("Edit");
			expect(
				card.shadowRoot?.querySelector('wa-dropdown-item[value="leave"]'),
			).not.toBeNull();

			await selectMenuItem(card, item);
			expect(edits).toEqual([sharedForEditor]);
			card.remove();
		}
	}
});

// ── Offline: Edit stays enabled in the menu ──────────────────────────────────

test("sin conexión, Editar sigue habilitado en el menú tanto en tarjeta completa como compacta", async () => {
	await page.viewport(1280, 800);
	const planned = event({
		startDate: new Date(2026, 5, 12, 21, 30),
		allDay: false,
	});

	for (const compact of [false, true]) {
		const card = await mountCard(planned, "u1", compact, offline);
		const item = menuEditItem(card);
		expect(standaloneEditButton(card)).toBeNull();
		expect(item).not.toBeNull();
		expect(item?.hasAttribute("disabled")).toBe(false);
		expect(
			card.shadowRoot
				?.querySelector('wa-dropdown-item[value="share"]')
				?.hasAttribute("disabled"),
		).toBe(true);
		expect(
			card.shadowRoot
				?.querySelector('wa-dropdown-item[value="delete"]')
				?.hasAttribute("disabled"),
		).toBe(true);
		card.remove();
	}
});

// ── Event page keeps its standalone Edit button ──────────────────────────────

test("la página del evento conserva su botón Editar visible para quien puede editar", async () => {
	for (const [width, height] of [
		[1280, 800],
		[390, 844],
	] as const) {
		await page.viewport(width, height);
		const ownerPage = await mountEventPage(event(), "u1");
		const editButton = ownerPage.shadowRoot?.querySelector<HTMLElement>(
			'wa-button[data-action="edit"]',
		);
		const navigations: unknown[] = [];
		ownerPage.addEventListener("planu-navigate", (e) =>
			navigations.push((e as CustomEvent).detail),
		);

		expect(editButton).not.toBeNull();
		expect(text(editButton)).toBe("Edit");
		expect(editButton?.closest("wa-dropdown")).toBeNull();
		const box = editButton?.getBoundingClientRect();
		expect(box?.width ?? 0).toBeGreaterThan(0);
		expect(box?.height ?? 0).toBeGreaterThan(0);

		editButton?.click();
		expect(navigations).toEqual([{ path: "/app/events/e1/edit" }]);
		ownerPage.remove();
	}

	const viewerPage = await mountEventPage(
		event({ memberIds: ["u1", "u2"], roles: { u2: "viewer" } }),
		"u2",
	);
	expect(
		viewerPage.shadowRoot?.querySelector('wa-button[data-action="edit"]'),
	).toBeNull();
	viewerPage.remove();
});
