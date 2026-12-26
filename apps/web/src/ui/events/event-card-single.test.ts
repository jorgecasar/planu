// Load the app theme so container-query widths, spacing, typography and
// clamping are measured with real Web Awesome tokens rather than browser fallbacks.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { ContextProvider } from "@lit/context";
import { afterEach, beforeAll, expect, test } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import { buildAgenda } from "../calendar/agenda-days.js";
import "../calendar/agenda-view.js";
import type { PlanuAgendaView } from "../calendar/agenda-view.js";
import { webAwesomeStyles } from "../styles/web-awesome.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";

// HU-970: single event card adapted to its container via container queries,
// with no media queries, identical internal structure with and without cover
// at every width, description only in "Next up", and 2-line clamping for long
// title and location with no horizontal overflow at 320 px.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%23c8402b'/%3E%3C/svg%3E";

const OWNER: SessionUser = {
	uid: "u1",
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Taller de cerámica en torno",
	description: "",
	location: "MARKER_LOC_DEFAULT",
	startDate: new Date(2026, 4, 14, 20, 30),
	endDate: new Date(2026, 4, 14, 22, 30),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: ["música", "verano"],
	createdAt: null,
	...overrides,
});

const nextFrame = (): Promise<void> =>
	new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function waitForRender(): Promise<void> {
	await nextFrame();
	await nextFrame();
}

async function waitForImages(root: ParentNode | null): Promise<void> {
	const images = [...(root?.querySelectorAll("img") ?? [])];
	await Promise.all(
		images.map((img) => {
			if (img.complete) return Promise.resolve();
			return new Promise<void>((resolve) => {
				img.addEventListener("load", () => resolve(), { once: true });
				img.addEventListener("error", () => resolve(), { once: true });
			});
		}),
	);
}

async function settleCard(card: PlanuEventCard): Promise<void> {
	await card.updateComplete;
	const md = card.shadowRoot?.querySelector<
		HTMLElement & {
			updateComplete?: Promise<unknown>;
			shadowRoot: ShadowRoot | null;
		}
	>("planu-markdown");
	if (md?.updateComplete) {
		await md.updateComplete;
		const wa = md.shadowRoot?.querySelector<
			HTMLElement & { updateComplete?: Promise<unknown> }
		>("wa-markdown");
		if (wa?.updateComplete) {
			await wa.updateComplete;
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
	}
	await waitForImages(card.shadowRoot);
	await waitForRender();
}

function createContainer(widthPx: number): HTMLDivElement {
	const container = document.createElement("div");
	container.style.boxSizing = "border-box";
	container.style.inlineSize = `${widthPx}px`;
	container.style.padding = "0";
	container.style.border = "0";
	document.body.append(container);
	return container;
}

async function mountCardInContainer(
	stored: StoredEvent,
	widthPx: number,
	uid: string | null = "u1",
): Promise<{ container: HTMLDivElement; card: PlanuEventCard }> {
	const container = createContainer(widthPx);
	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.event = stored;
	(card as unknown as { user: unknown }).user = uid ? OWNER : null;
	container.append(card);
	await settleCard(card);
	return { container, card };
}

async function resizeContainer(
	container: HTMLElement,
	widthPx: number,
	cards: readonly PlanuEventCard[],
): Promise<void> {
	container.style.inlineSize = `${widthPx}px`;
	await Promise.all(cards.map((card) => settleCard(card)));
}

function collectCssRules(rules: CSSRuleList): CSSRule[] {
	const collected: CSSRule[] = [];
	for (const rule of rules) {
		collected.push(rule);
		if ("cssRules" in rule && rule.cssRules) {
			collected.push(...collectCssRules(rule.cssRules as CSSRuleList));
		}
	}
	return collected;
}

function isVisibleElement(el: Element | null | undefined): el is HTMLElement {
	if (!(el instanceof HTMLElement)) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
		return false;
	}
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

function textWithoutScripts(root: ParentNode): string {
	let result = "";
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		const parent = node.parentElement;
		if (parent?.closest("script, style")) continue;
		result += node.textContent ?? "";
	}
	return result;
}

/** Finds the deepest element inside the card's shadow DOM whose text holds `marker`. */
function findTextElement(
	root: ShadowRoot | null,
	marker: string,
): HTMLElement | null {
	if (!root) return null;
	const candidates = [...root.querySelectorAll<HTMLElement>("*")].filter(
		(el) => {
			if (
				el.closest("wa-dialog, wa-dropdown, script, style, .wa-visually-hidden")
			) {
				return false;
			}
			const ownText =
				el.localName === "planu-markdown" && el.shadowRoot
					? textWithoutScripts(el.shadowRoot)
					: (el.textContent ?? "");
			return ownText.includes(marker);
		},
	);
	const deepest = candidates.filter(
		(el) =>
			!candidates.some((other) => other !== el && el.contains(other)) &&
			el.localName !== "slot",
	);
	return deepest[0] ?? candidates.at(-1) ?? null;
}

/** Finds the visible description element containing `marker`, or null if hidden/absent. */
function findVisibleDescription(
	card: PlanuEventCard,
	marker: string,
): HTMLElement | null {
	const el = findTextElement(card.shadowRoot, marker);
	if (!el || !isVisibleElement(el)) return null;
	return el;
}

interface CoverLayout {
	hasImage: boolean;
	imageVisible: boolean;
	coverOnTop: boolean;
	coverOnSide: boolean;
	coverSpansTop: boolean;
	coverSideFraction: number;
}

function measureCoverLayout(card: PlanuEventCard): CoverLayout {
	const root = card.shadowRoot;
	const img = root?.querySelector("img") ?? null;
	const h3 = root?.querySelector("h3") ?? null;
	const dateBlock = root?.querySelector(".date-block") ?? null;
	const cardRect = card.getBoundingClientRect();
	if (!img || !h3 || !dateBlock) {
		return {
			hasImage: Boolean(img),
			imageVisible: false,
			coverOnTop: false,
			coverOnSide: false,
			coverSpansTop: false,
			coverSideFraction: 0,
		};
	}
	const imgRect = img.getBoundingClientRect();
	const h3Rect = h3.getBoundingClientRect();
	const dateRect = dateBlock.getBoundingClientRect();
	const imageVisible = imgRect.width > 0 && imgRect.height > 0;
	const coverOnTop =
		imageVisible &&
		imgRect.bottom <= h3Rect.top + 1 &&
		imgRect.bottom <= dateRect.top + 1;
	const horizontallyBeside =
		(imgRect.right <= h3Rect.left + 1 && imgRect.right <= dateRect.left + 1) ||
		(h3Rect.right <= imgRect.left + 1 && dateRect.right <= imgRect.left + 1);
	const verticallyOverlapping =
		imgRect.top < h3Rect.bottom && imgRect.bottom > h3Rect.top;
	const coverOnSide =
		imageVisible && horizontallyBeside && verticallyOverlapping;
	return {
		hasImage: true,
		imageVisible,
		coverOnTop,
		coverOnSide,
		coverSpansTop: imgRect.width >= cardRect.width - 6,
		coverSideFraction: cardRect.width > 0 ? imgRect.width / cardRect.width : 0,
	};
}

type ColumnAlignment = "under-date" | "under-title" | "other";

function classifyColumn(
	rect: DOMRect,
	dateRect: DOMRect,
	titleRect: DOMRect,
	allowIconLeadPx: number,
): ColumnAlignment {
	if (rect.left >= dateRect.left - 4 && rect.left < titleRect.left - 4) {
		return "under-date";
	}
	if (
		rect.left >= titleRect.left - 4 &&
		rect.left <= titleRect.left + allowIconLeadPx
	) {
		return "under-title";
	}
	return "other";
}

interface BodyStructure {
	complete: boolean;
	dateLeftOfTitle: boolean;
	triggerRightOfTitle: boolean;
	triggerInHeaderRow: boolean;
	whenBelowTitle: boolean;
	locationBelowTitle: boolean;
	whenNotRightColumn: boolean;
	locationNotRightColumn: boolean;
	tagsBelowMeta: boolean;
	metaColumn: ColumnAlignment;
	tagsColumn: ColumnAlignment;
}

function measureBodyStructure(
	card: PlanuEventCard,
	locationMarker: string,
	yearMarker = "2026",
): BodyStructure {
	const root = card.shadowRoot;
	const dateBlock = root?.querySelector<HTMLElement>(".date-block") ?? null;
	const h3 = root?.querySelector<HTMLElement>("h3") ?? null;
	const trigger =
		root?.querySelector<HTMLElement>('wa-dropdown [slot="trigger"]') ?? null;
	const whenEl = findTextElement(root, yearMarker);
	const locEl = findTextElement(root, locationMarker);
	const tagsList = root?.querySelector<HTMLElement>("ul") ?? null;

	if (!dateBlock || !h3 || !trigger || !whenEl || !locEl || !tagsList) {
		return {
			complete: false,
			dateLeftOfTitle: false,
			triggerRightOfTitle: false,
			triggerInHeaderRow: false,
			whenBelowTitle: false,
			locationBelowTitle: false,
			whenNotRightColumn: false,
			locationNotRightColumn: false,
			tagsBelowMeta: false,
			metaColumn: "other",
			tagsColumn: "other",
		};
	}

	const dateRect = dateBlock.getBoundingClientRect();
	const titleRect = h3.getBoundingClientRect();
	const triggerRect = trigger.getBoundingClientRect();
	const whenRect = whenEl.getBoundingClientRect();
	const locRect = locEl.getBoundingClientRect();
	const tagsRect = tagsList.getBoundingClientRect();

	return {
		complete: true,
		dateLeftOfTitle: dateRect.right <= titleRect.left + 1,
		triggerRightOfTitle: triggerRect.left >= titleRect.right - 1,
		triggerInHeaderRow: triggerRect.top < titleRect.bottom,
		whenBelowTitle: whenRect.top >= titleRect.bottom - 2,
		locationBelowTitle: locRect.top >= titleRect.bottom - 2,
		whenNotRightColumn: whenRect.left < titleRect.right,
		locationNotRightColumn: locRect.left < titleRect.right,
		tagsBelowMeta:
			tagsRect.top >= Math.max(whenRect.bottom, locRect.bottom) - 2,
		metaColumn: classifyColumn(whenRect, dateRect, titleRect, 32),
		tagsColumn: classifyColumn(tagsRect, dateRect, titleRect, 8),
	};
}

async function mountGroupsInContainer(
	sections: PlanuEventGroups["sections"],
	widthPx: number,
	narrowed = false,
): Promise<{
	container: HTMLDivElement;
	groups: PlanuEventGroups;
	cards: PlanuEventCard[];
}> {
	const container = createContainer(widthPx);
	new ContextProvider(container, {
		context: userContext,
		initialValue: OWNER,
	});
	const groups = document.createElement(
		"planu-event-groups",
	) as PlanuEventGroups;
	groups.sections = sections;
	groups.narrowed = narrowed;
	container.append(groups);
	await groups.updateComplete;
	const cards = [
		...(groups.shadowRoot?.querySelectorAll<PlanuEventCard>(
			"planu-event-card",
		) ?? []),
	];
	await Promise.all(cards.map((card) => settleCard(card)));
	return { container, groups, cards };
}

function cardByTitle(
	cards: readonly PlanuEventCard[],
	title: string,
): PlanuEventCard | undefined {
	return cards.find((card) => card.event.title === title);
}

function measureOverflow(
	container: HTMLElement,
	card: PlanuEventCard,
	extraElements: readonly (HTMLElement | null)[],
): {
	containerOverflows: boolean;
	cardOverflows: boolean;
	cardWidth: number;
	maxChildRightDelta: number;
} {
	const cardRect = card.getBoundingClientRect();
	const trigger =
		card.shadowRoot?.querySelector<HTMLElement>(
			'wa-dropdown [slot="trigger"]',
		) ?? null;
	const dateBlock =
		card.shadowRoot?.querySelector<HTMLElement>(".date-block") ?? null;
	const h3 = card.shadowRoot?.querySelector<HTMLElement>("h3") ?? null;
	const img = card.shadowRoot?.querySelector<HTMLElement>("img") ?? null;
	const tracked = [dateBlock, h3, trigger, img, ...extraElements].filter(
		(el): el is HTMLElement => el !== null && isVisibleElement(el),
	);
	const maxChildRightDelta = tracked.reduce(
		(max, el) =>
			Math.max(max, el.getBoundingClientRect().right - cardRect.right),
		0,
	);
	return {
		containerOverflows: container.scrollWidth > container.clientWidth + 1,
		cardOverflows: card.scrollWidth > card.clientWidth + 1,
		cardWidth: cardRect.width,
		maxChildRightDelta,
	};
}

function hitInsideCard(
	card: PlanuEventCard,
	target: Element | null | undefined,
): Element | null {
	if (target instanceof HTMLElement) {
		target.scrollIntoView({ block: "center", inline: "center" });
	}
	const box = target?.getBoundingClientRect();
	if (!box || box.width === 0 || box.height === 0) return null;
	return (
		card.shadowRoot?.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		) ?? null
	);
}

beforeAll(async () => {
	await document.fonts.ready;
});

afterEach(() => {
	document.body.replaceChildren();
});

// ── 1. Container queries, no media queries, cover top < 460px / side >= 460px ─

test("event-card usa container queries (inline-size) y ninguna media query en sus estilos propios", async () => {
	const { card } = await mountCardInContainer(
		makeEvent({ imageUrl: COVER_SVG }),
		560,
	);
	const sharedSheets = new Set(
		webAwesomeStyles
			.map((sheet) => sheet.styleSheet)
			.filter((sheet): sheet is CSSStyleSheet => sheet !== undefined),
	);
	const ownSheets = (card.shadowRoot?.adoptedStyleSheets ?? []).filter(
		(sheet) => !sharedSheets.has(sheet),
	);
	const ownRules = ownSheets.flatMap((sheet) =>
		collectCssRules(sheet.cssRules),
	);
	const containerRules = ownRules.filter(
		(rule) => rule instanceof CSSContainerRule,
	);
	const mediaRules = ownRules.filter((rule) => rule instanceof CSSMediaRule);
	const hasInlineSizeContainer =
		getComputedStyle(card).containerType === "inline-size" ||
		[...(card.shadowRoot?.querySelectorAll("*") ?? [])].some(
			(el) => getComputedStyle(el).containerType === "inline-size",
		);

	expect(ownSheets.length).toBeGreaterThan(0);
	expect(hasInlineSizeContainer).toBe(true);
	expect(containerRules.length).toBeGreaterThan(0);
	expect(mediaRules).toEqual([]);
});

test("la portada va arriba por debajo de 460 px y pasa a un lado desde 460 px según el ancho del contenedor", async () => {
	const { container, card } = await mountCardInContainer(
		makeEvent({ imageUrl: COVER_SVG }),
		340,
	);

	// Narrow (< 460 px): cover on top, even while the viewport stays wide.
	const at340 = measureCoverLayout(card);
	expect(at340.coverOnTop).toBe(true);
	expect(at340.coverOnSide).toBe(false);
	expect(at340.coverSpansTop).toBe(true);

	await resizeContainer(container, 459, [card]);
	const at459 = measureCoverLayout(card);
	expect(at459.coverOnTop).toBe(true);
	expect(at459.coverOnSide).toBe(false);
	expect(at459.coverSpansTop).toBe(true);

	// Medium & wide (>= 460 px): cover moves beside the content.
	for (const width of [460, 560, 900]) {
		await resizeContainer(container, width, [card]);
		const layout = measureCoverLayout(card);
		expect(layout.coverOnSide, `${width}px`).toBe(true);
		expect(layout.coverOnTop, `${width}px`).toBe(false);
		expect(layout.coverSideFraction, `${width}px`).toBeGreaterThan(0.15);
		expect(layout.coverSideFraction, `${width}px`).toBeLessThan(0.6);
	}

	// Shrinking back below 460 px returns the cover to the top.
	await resizeContainer(container, 340, [card]);
	const backTo340 = measureCoverLayout(card);
	expect(backTo340.coverOnTop).toBe(true);
	expect(backTo340.coverOnSide).toBe(false);
});

// ── 2. Same internal structure with and without cover at every width ─────────

test("con y sin portada mantienen la misma estructura interna a 340 px, 560 px y 900 px", async () => {
	const location = "MARKER_LOC_SAME_STRUCTURE";
	const withCover = await mountCardInContainer(
		makeEvent({ imageUrl: COVER_SVG, location }),
		340,
	);
	const withoutCover = await mountCardInContainer(
		makeEvent({ imageUrl: "", location }),
		340,
	);

	for (const width of [340, 560, 900]) {
		await resizeContainer(withCover.container, width, [withCover.card]);
		await resizeContainer(withoutCover.container, width, [withoutCover.card]);

		const a = measureBodyStructure(withCover.card, location);
		const b = measureBodyStructure(withoutCover.card, location);

		expect(a.complete, `with cover ${width}px`).toBe(true);
		expect(b.complete, `without cover ${width}px`).toBe(true);

		expect(a.dateLeftOfTitle, `with cover ${width}px`).toBe(true);
		expect(b.dateLeftOfTitle, `without cover ${width}px`).toBe(true);
		expect(a.triggerRightOfTitle, `with cover ${width}px`).toBe(true);
		expect(b.triggerRightOfTitle, `without cover ${width}px`).toBe(true);
		expect(a.triggerInHeaderRow, `with cover ${width}px`).toBe(true);
		expect(b.triggerInHeaderRow, `without cover ${width}px`).toBe(true);

		// Metadata stays below the title — never split into a 4-column row when wide.
		expect(a.whenBelowTitle, `with cover ${width}px`).toBe(true);
		expect(b.whenBelowTitle, `without cover ${width}px`).toBe(true);
		expect(a.locationBelowTitle, `with cover ${width}px`).toBe(true);
		expect(b.locationBelowTitle, `without cover ${width}px`).toBe(true);
		expect(a.whenNotRightColumn, `with cover ${width}px`).toBe(true);
		expect(b.whenNotRightColumn, `without cover ${width}px`).toBe(true);
		expect(a.locationNotRightColumn, `with cover ${width}px`).toBe(true);
		expect(b.locationNotRightColumn, `without cover ${width}px`).toBe(true);
		expect(a.tagsBelowMeta, `with cover ${width}px`).toBe(true);
		expect(b.tagsBelowMeta, `without cover ${width}px`).toBe(true);

		expect(a.metaColumn, `${width}px`).not.toBe("other");
		expect(a.metaColumn, `${width}px`).toBe(b.metaColumn);
		expect(a.tagsColumn, `${width}px`).not.toBe("other");
		expect(a.tagsColumn, `${width}px`).toBe(b.tagsColumn);
	}
});

// ── 3. Single card across sections & description ONLY in «Lo próximo» ────────

test("en todas las secciones se usa la misma tarjeta y la descripción sólo se muestra en «Lo próximo»", async () => {
	const sections: PlanuEventGroups["sections"] = {
		next: makeEvent({
			id: "next-1",
			title: "Evento próximo",
			description: "MARKER_DESC_NEXT",
			imageUrl: COVER_SVG,
			tags: ["música"],
		}),
		endingSoon: [
			{
				event: makeEvent({
					id: "end-1",
					title: "Evento que acaba",
					description: "MARKER_DESC_ENDING",
					imageUrl: COVER_SVG,
					tags: ["cine"],
				}),
				daysLeft: 3,
			},
		],
		upcoming: [
			makeEvent({
				id: "up-1",
				title: "Evento futuro",
				description: "MARKER_DESC_UPCOMING",
				imageUrl: COVER_SVG,
				tags: ["taller"],
			}),
		],
		undated: [
			makeEvent({
				id: "undated-1",
				title: "Evento sin fecha",
				description: "MARKER_DESC_UNDATED",
				startDate: null,
				endDate: null,
				imageUrl: COVER_SVG,
				tags: ["ideas"],
			}),
		],
		past: [
			makeEvent({
				id: "past-1",
				title: "Evento pasado",
				description: "MARKER_DESC_PAST",
				startDate: new Date(2025, 4, 10, 18, 0),
				endDate: new Date(2025, 4, 10, 20, 0),
				imageUrl: COVER_SVG,
				tags: ["recuerdo"],
			}),
		],
	};

	const { container, cards } = await mountGroupsInContainer(
		sections,
		340,
		true,
	);
	const nextCard = cardByTitle(cards, "Evento próximo");
	const endingCard = cardByTitle(cards, "Evento que acaba");
	const upcomingCard = cardByTitle(cards, "Evento futuro");
	const undatedCard = cardByTitle(cards, "Evento sin fecha");
	const pastCard = cardByTitle(cards, "Evento pasado");

	expect(cards).toHaveLength(5);
	expect(nextCard).toBeDefined();
	expect(endingCard).toBeDefined();
	expect(upcomingCard).toBeDefined();
	expect(undatedCard).toBeDefined();
	expect(pastCard).toBeDefined();

	for (const width of [340, 560, 900]) {
		await resizeContainer(container, width, cards);

		// Unified card: every section keeps cover and tags instead of a stripped compact mode.
		for (const card of cards) {
			const img = card.shadowRoot?.querySelector("img");
			const tagItems = card.shadowRoot?.querySelectorAll("ul li") ?? [];
			expect(
				isVisibleElement(img),
				`cover visible in ${card.event.title} at ${width}px`,
			).toBe(true);
			expect(
				tagItems.length,
				`tags present in ${card.event.title} at ${width}px`,
			).toBeGreaterThan(0);
		}

		// Description is shown ONLY on "Next up" at every width (including >= 460 px).
		expect(
			nextCard ? findVisibleDescription(nextCard, "MARKER_DESC_NEXT") : null,
			`next description visible at ${width}px`,
		).not.toBeNull();
		expect(
			endingCard
				? findVisibleDescription(endingCard, "MARKER_DESC_ENDING")
				: "missing",
			`endingSoon description hidden at ${width}px`,
		).toBeNull();
		expect(
			upcomingCard
				? findVisibleDescription(upcomingCard, "MARKER_DESC_UPCOMING")
				: "missing",
			`upcoming description hidden at ${width}px`,
		).toBeNull();
		expect(
			undatedCard
				? findVisibleDescription(undatedCard, "MARKER_DESC_UNDATED")
				: "missing",
			`undated description hidden at ${width}px`,
		).toBeNull();
		expect(
			pastCard
				? findVisibleDescription(pastCard, "MARKER_DESC_PAST")
				: "missing",
			`past description hidden at ${width}px`,
		).toBeNull();
	}
});

test("en «Lo próximo», la tarjeta mantiene la misma estructura con y sin portada en cualquier ancho", async () => {
	const location = "MARKER_LOC_NEXT_STRUCT";
	const description = "MARKER_DESC_NEXT_STRUCT";
	const withCover = await mountGroupsInContainer(
		{
			next: makeEvent({
				id: "next-cover",
				title: "Concierto en la azotea",
				description,
				location,
				imageUrl: COVER_SVG,
			}),
			endingSoon: [],
			upcoming: [],
			undated: [],
			past: [],
		},
		340,
	);
	const withoutCover = await mountGroupsInContainer(
		{
			next: makeEvent({
				id: "next-nocover",
				title: "Concierto en la azotea",
				description,
				location,
				imageUrl: "",
			}),
			endingSoon: [],
			upcoming: [],
			undated: [],
			past: [],
		},
		340,
	);
	const cardWith = withCover.cards[0];
	const cardWithout = withoutCover.cards[0];
	expect(cardWith).toBeDefined();
	expect(cardWithout).toBeDefined();

	if (!cardWith || !cardWithout) return;

	for (const width of [340, 560, 900]) {
		await resizeContainer(withCover.container, width, [cardWith]);
		await resizeContainer(withoutCover.container, width, [cardWithout]);

		const descWith = findVisibleDescription(cardWith, description);
		const descWithout = findVisibleDescription(cardWithout, description);
		expect(descWith, `with cover desc at ${width}px`).not.toBeNull();
		expect(descWithout, `without cover desc at ${width}px`).not.toBeNull();

		const titleWith = cardWith.shadowRoot
			?.querySelector("h3")
			?.getBoundingClientRect();
		const titleWithout = cardWithout.shadowRoot
			?.querySelector("h3")
			?.getBoundingClientRect();
		const descWithRect = descWith?.getBoundingClientRect();
		const descWithoutRect = descWithout?.getBoundingClientRect();

		expect(
			descWithRect && titleWith && descWithRect.top >= titleWith.bottom - 2,
			`with cover desc below title at ${width}px`,
		).toBe(true);
		expect(
			descWithoutRect &&
				titleWithout &&
				descWithoutRect.top >= titleWithout.bottom - 2,
			`without cover desc below title at ${width}px`,
		).toBe(true);
		expect(
			descWithRect && titleWith && descWithRect.left < titleWith.right,
			`with cover desc not right column at ${width}px`,
		).toBe(true);
		expect(
			descWithoutRect &&
				titleWithout &&
				descWithoutRect.left < titleWithout.right,
			`without cover desc not right column at ${width}px`,
		).toBe(true);

		const a = measureBodyStructure(cardWith, location);
		const b = measureBodyStructure(cardWithout, location);
		expect(a.complete, `with cover ${width}px`).toBe(true);
		expect(b.complete, `without cover ${width}px`).toBe(true);
		expect(a.dateLeftOfTitle, `with cover ${width}px`).toBe(true);
		expect(b.dateLeftOfTitle, `without cover ${width}px`).toBe(true);
		expect(a.triggerRightOfTitle, `with cover ${width}px`).toBe(true);
		expect(b.triggerRightOfTitle, `without cover ${width}px`).toBe(true);
		expect(a.triggerInHeaderRow, `with cover ${width}px`).toBe(true);
		expect(b.triggerInHeaderRow, `without cover ${width}px`).toBe(true);
		expect(a.whenBelowTitle, `with cover ${width}px`).toBe(true);
		expect(b.whenBelowTitle, `without cover ${width}px`).toBe(true);
		expect(a.whenNotRightColumn, `with cover ${width}px`).toBe(true);
		expect(b.whenNotRightColumn, `without cover ${width}px`).toBe(true);
		expect(a.tagsBelowMeta, `with cover ${width}px`).toBe(true);
		expect(b.tagsBelowMeta, `without cover ${width}px`).toBe(true);
		expect(a.metaColumn, `${width}px`).not.toBe("other");
		expect(a.metaColumn, `${width}px`).toBe(b.metaColumn);
		expect(a.tagsColumn, `${width}px`).not.toBe("other");
		expect(a.tagsColumn, `${width}px`).toBe(b.tagsColumn);
	}
});

test("en la vista agenda ninguna tarjeta muestra descripción en ningún ancho", async () => {
	const now = new Date(2026, 4, 10, 10, 0);
	const upcoming = makeEvent({
		id: "ag-up",
		title: "Agenda futuro",
		description: "MARKER_DESC_AGENDA_UPCOMING",
		startDate: new Date(2026, 4, 20, 19, 0),
		endDate: new Date(2026, 4, 20, 21, 0),
		imageUrl: COVER_SVG,
		tags: ["cine"],
	});
	const undated = makeEvent({
		id: "ag-undated",
		title: "Agenda sin fecha",
		description: "MARKER_DESC_AGENDA_UNDATED",
		startDate: null,
		endDate: null,
		imageUrl: COVER_SVG,
		tags: ["ideas"],
	});
	const past = makeEvent({
		id: "ag-past",
		title: "Agenda pasado",
		description: "MARKER_DESC_AGENDA_PAST",
		startDate: new Date(2026, 4, 1, 18, 0),
		endDate: new Date(2026, 4, 1, 20, 0),
		imageUrl: COVER_SVG,
		tags: ["archivo"],
	});

	const container = createContainer(340);
	new ContextProvider(container, { context: userContext, initialValue: OWNER });
	const agendaView = document.createElement(
		"planu-agenda-view",
	) as PlanuAgendaView;
	agendaView.agenda = buildAgenda([upcoming, undated, past], {
		now,
		locale: "es",
	});
	agendaView.narrowed = true;
	container.append(agendaView);
	await agendaView.updateComplete;
	const cards = [
		...(agendaView.shadowRoot?.querySelectorAll<PlanuEventCard>(
			"planu-event-card",
		) ?? []),
	];
	await Promise.all(cards.map((card) => settleCard(card)));

	expect(cards).toHaveLength(3);

	for (const width of [340, 560, 900]) {
		await resizeContainer(container, width, cards);
		expect(
			cards.map((card) =>
				findVisibleDescription(card, card.event.description ?? ""),
			),
			`agenda descriptions at ${width}px`,
		).toEqual([null, null, null]);
	}
});

// ── 4. Long title & location clamp to 2 lines without overflowing at 320 px ──

test("a 320 px, un título largo se recorta a dos líneas sin desbordar la tarjeta", async () => {
	const longTitle =
		"Festival internacional de ilustración independiente, autoedición gráfica, fanzines experimentales, talleres abiertos y mesas redondas en el centro cultural";
	const unbrokenTitle = `MARKER_TITLE_${"a".repeat(120)}`;

	for (const imageUrl of [COVER_SVG, ""]) {
		const shortMount = await mountCardInContainer(
			makeEvent({ title: "Concierto", imageUrl }),
			320,
		);
		const shortH3 =
			shortMount.card.shadowRoot?.querySelector<HTMLElement>("h3");
		const shortHeight = shortH3?.getBoundingClientRect().height ?? 0;
		shortMount.container.remove();

		const longMount = await mountCardInContainer(
			makeEvent({ title: longTitle, imageUrl }),
			320,
		);
		const longH3 = longMount.card.shadowRoot?.querySelector<HTMLElement>("h3");
		const longHeight = longH3?.getBoundingClientRect().height ?? 0;
		const longOverflow = measureOverflow(longMount.container, longMount.card, [
			longH3 ?? null,
		]);
		longMount.container.remove();

		const unbrokenMount = await mountCardInContainer(
			makeEvent({ title: unbrokenTitle, imageUrl }),
			320,
		);
		const unbrokenH3 =
			unbrokenMount.card.shadowRoot?.querySelector<HTMLElement>("h3");
		const unbrokenHeight = unbrokenH3?.getBoundingClientRect().height ?? 0;
		const unbrokenOverflow = measureOverflow(
			unbrokenMount.container,
			unbrokenMount.card,
			[unbrokenH3 ?? null],
		);
		unbrokenMount.container.remove();

		const variant = imageUrl ? "with cover" : "without cover";
		expect(shortHeight, variant).toBeGreaterThan(0);
		expect(longHeight, variant).toBeGreaterThan(shortHeight);
		expect(longHeight, variant).toBeLessThanOrEqual(2 * shortHeight + 2);
		expect(unbrokenHeight, variant).toBeLessThanOrEqual(2 * shortHeight + 2);

		expect(longOverflow.containerOverflows, variant).toBe(false);
		expect(longOverflow.cardOverflows, variant).toBe(false);
		expect(longOverflow.cardWidth, variant).toBeLessThanOrEqual(321);
		expect(longOverflow.maxChildRightDelta, variant).toBeLessThanOrEqual(1);

		expect(unbrokenOverflow.containerOverflows, variant).toBe(false);
		expect(unbrokenOverflow.cardOverflows, variant).toBe(false);
		expect(unbrokenOverflow.cardWidth, variant).toBeLessThanOrEqual(321);
		expect(unbrokenOverflow.maxChildRightDelta, variant).toBeLessThanOrEqual(1);
	}
});

test("a 320 px, una ubicación larga se recorta a dos líneas sin desbordar la tarjeta", async () => {
	const shortLocation = "MARKER_LOC_A";
	const longLocation =
		"MARKER_LOC_LONG Nave 16 del Centro de Creación Contemporánea Matadero, Paseo de la Chopera 14, Planta Baja, Acceso Sur, Pabellón Principal, Madrid";
	const unbrokenLocation = `MARKER_LOC_${"z".repeat(120)}`;

	for (const imageUrl of [COVER_SVG, ""]) {
		const shortMount = await mountCardInContainer(
			makeEvent({ location: shortLocation, imageUrl }),
			320,
		);
		const shortLocEl = findTextElement(
			shortMount.card.shadowRoot,
			shortLocation,
		);
		const shortHeight = shortLocEl?.getBoundingClientRect().height ?? 0;
		shortMount.container.remove();

		const longMount = await mountCardInContainer(
			makeEvent({ location: longLocation, imageUrl }),
			320,
		);
		const longLocEl = findTextElement(longMount.card.shadowRoot, longLocation);
		const longHeight = longLocEl?.getBoundingClientRect().height ?? 0;
		const longOverflow = measureOverflow(longMount.container, longMount.card, [
			longLocEl,
		]);
		longMount.container.remove();

		const unbrokenMount = await mountCardInContainer(
			makeEvent({ location: unbrokenLocation, imageUrl }),
			320,
		);
		const unbrokenLocEl = findTextElement(
			unbrokenMount.card.shadowRoot,
			unbrokenLocation,
		);
		const unbrokenHeight = unbrokenLocEl?.getBoundingClientRect().height ?? 0;
		const unbrokenOverflow = measureOverflow(
			unbrokenMount.container,
			unbrokenMount.card,
			[unbrokenLocEl],
		);
		unbrokenMount.container.remove();

		const variant = imageUrl ? "with cover" : "without cover";
		expect(shortHeight, variant).toBeGreaterThan(0);
		expect(longHeight, variant).toBeGreaterThan(shortHeight);
		expect(longHeight, variant).toBeLessThanOrEqual(2 * shortHeight + 2);
		expect(unbrokenHeight, variant).toBeLessThanOrEqual(2 * shortHeight + 2);

		expect(longOverflow.containerOverflows, variant).toBe(false);
		expect(longOverflow.cardOverflows, variant).toBe(false);
		expect(longOverflow.cardWidth, variant).toBeLessThanOrEqual(321);
		expect(longOverflow.maxChildRightDelta, variant).toBeLessThanOrEqual(1);

		expect(unbrokenOverflow.containerOverflows, variant).toBe(false);
		expect(unbrokenOverflow.cardOverflows, variant).toBe(false);
		expect(unbrokenOverflow.cardWidth, variant).toBeLessThanOrEqual(321);
		expect(unbrokenOverflow.maxChildRightDelta, variant).toBeLessThanOrEqual(1);
	}
});

// ── 5. Preserved interactions across widths: whole card opens & actions menu ─

test("la tarjeta entera abre el evento y el menú de acciones responde a 320 px, 560 px y 900 px", async () => {
	const stored = makeEvent({
		id: "e-open",
		location: "MARKER_LOC_CLICK",
		imageUrl: COVER_SVG,
	});
	const { container, card } = await mountCardInContainer(stored, 320);

	for (const width of [320, 560, 900]) {
		await resizeContainer(container, width, [card]);

		const navigations: unknown[] = [];
		const onNavigate = (e: Event) =>
			navigations.push((e as CustomEvent).detail);
		card.addEventListener("planu-navigate", onNavigate);

		const img = card.shadowRoot?.querySelector("img");
		const locEl = findTextElement(card.shadowRoot, "MARKER_LOC_CLICK");
		const hitCover = hitInsideCard(card, img);
		const hitMeta = hitInsideCard(card, locEl);

		expect(hitCover?.closest("a"), `cover hit at ${width}px`).not.toBeNull();
		expect(hitMeta?.closest("a"), `meta hit at ${width}px`).not.toBeNull();

		(hitCover?.closest("a") as HTMLElement | null)?.click();
		(hitMeta?.closest("a") as HTMLElement | null)?.click();
		card.removeEventListener("planu-navigate", onNavigate);

		expect(navigations, `navigations at ${width}px`).toEqual([
			{ path: "/app/events/e-open" },
			{ path: "/app/events/e-open" },
		]);

		// The «⋯» menu trigger sits above the stretched link and keeps Edit inside it.
		const trigger = card.shadowRoot?.querySelector<HTMLElement>(
			'wa-dropdown [slot="trigger"]',
		);
		const hitTrigger = hitInsideCard(card, trigger);
		expect(hitTrigger?.closest("wa-button"), `trigger hit at ${width}px`).toBe(
			trigger,
		);

		const edits: unknown[] = [];
		const onEdit = (e: Event) => edits.push((e as CustomEvent).detail);
		card.addEventListener("planu-edit-event", onEdit);
		const editItem = card.shadowRoot?.querySelector<HTMLElement>(
			'wa-dropdown > wa-dropdown-item[value="edit"]',
		);
		expect(editItem, `edit in menu at ${width}px`).not.toBeNull();
		card.shadowRoot?.querySelector("wa-dropdown")?.dispatchEvent(
			new CustomEvent("wa-select", {
				detail: { item: editItem },
				bubbles: true,
			}),
		);
		await card.updateComplete;
		card.removeEventListener("planu-edit-event", onEdit);

		expect(edits, `edit event at ${width}px`).toEqual([stored]);
	}
});
