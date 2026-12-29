import { ContextProvider } from "@lit/context";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import "./event-groups.js";
import "./event-page.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventGroups } from "./event-groups.js";
import type { PlanuEventPage } from "./event-page.js";

// HU-1141: the listing card has no Edit action at any viewport width (neither
// standalone button, native button, nor menu item). The event page keeps its
// own standalone Edit button for users who can edit.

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

const text = (node: Element | null | undefined): string =>
	node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** Any Edit button or menu item in the card, including native `<button>`. */
function cardEditControl(el: PlanuEventCard): Element | null {
	return (
		[
			...(el.shadowRoot?.querySelectorAll(
				'button, wa-button, wa-dropdown-item, [role="button"], [role="menuitem"]',
			) ?? []),
		].find(
			(node) =>
				!node.hasAttribute("data-info-url") &&
				(/\b(edit|editar)\b/i.test(text(node)) ||
					/\b(edit|editar)\b/i.test(node.getAttribute("aria-label") ?? "") ||
					node.getAttribute("value") === "edit"),
		) ?? null
	);
}

async function mountCard(
	stored: StoredEvent,
	uid: string | null,
	compact: boolean,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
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

// ── No Edit control anywhere on the listing card at any width ────────────────

test.each([
	["móvil", 390, 844],
	["tableta", 768, 1024],
	["escritorio", 1280, 800],
	["pantalla ancha", 1600, 900],
] as const)(
	"en %s (%ipx), ni la tarjeta compacta ni la completa muestran Editar",
	async (_label, width, height) => {
		await page.viewport(width, height);

		const compact = await mountCard(event(), "u1", true);
		expect(cardEditControl(compact)).toBeNull();
		expect(compact.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
		compact.remove();

		const full = await mountCard(event(), "u1", false);
		expect(cardEditControl(full)).toBeNull();
		expect(full.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
		full.remove();
	},
);

test("en «Lo próximo» y en el resto de grupos, ninguna tarjeta tiene botón ni menú de Editar", async () => {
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
			byMonth: [{ month: new Date(2026, 11), events: [upcomingEvent] }],
			anytime: [],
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

		expect(nextCard ? cardEditControl(nextCard) : undefined).toBeNull();
		expect(nextCard?.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
		expect(upcomingCard ? cardEditControl(upcomingCard) : undefined).toBeNull();
		expect(upcomingCard?.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
		host.remove();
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
