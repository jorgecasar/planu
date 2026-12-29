// Load the app theme so brand, surface, warning and neutral tokens resolve to
// real Web Awesome values when measuring borders, shadows, colours and axe.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, beforeAll, expect, test } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";

// HU-960: the featured ("Next up") card is the one without `compact`. It
// shares structure, typography and the actions menu with compact cards, and
// stands out only by emphasis: visible brand-coloured `aria-hidden` "Next up"
// marker above the title, brand-tinted border and stronger shadow, loud brand
// date block (except end-only and undated, which keep their own colours), and
// larger cover sizing across container widths.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 360'%3E%3Crect width='640' height='360' fill='%232b1f3a'/%3E%3C/svg%3E";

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
	title: "Concierto acústico al atardecer",
	description: "MARKER_DESC_FEATURED Entrada libre hasta completar aforo.",
	location: "MARKER_LOC_FEATURED Azotea del centro cultural",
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
	const waCard = card.shadowRoot?.querySelector<
		HTMLElement & { updateComplete?: Promise<unknown> }
	>("wa-card");
	if (waCard?.updateComplete) {
		await waCard.updateComplete;
	}
	await waitForImages(card.shadowRoot);
	await nextFrame();
	await nextFrame();
}

function createContainer(widthPx: number): HTMLDivElement {
	const container = document.createElement("div");
	container.style.boxSizing = "border-box";
	container.style.inlineSize = `${widthPx}px`;
	container.style.padding = "16px";
	container.style.background = "var(--wa-color-surface-default)";
	document.body.append(container);
	return container;
}

async function mountCard(
	container: HTMLElement,
	stored: StoredEvent,
	compact: boolean,
): Promise<PlanuEventCard> {
	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.compact = compact;
	card.event = stored;
	(card as unknown as { user: unknown }).user = OWNER;
	container.append(card);
	await settleCard(card);
	return card;
}

async function resizeContainer(
	container: HTMLElement,
	widthPx: number,
	cards: readonly PlanuEventCard[],
): Promise<void> {
	container.style.inlineSize = `${widthPx}px`;
	await Promise.all(cards.map((card) => settleCard(card)));
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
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

function findMarker(card: PlanuEventCard, label: string): HTMLElement | null {
	const root = card.shadowRoot;
	if (!root) return null;
	const matches = [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
		if (
			el.closest("wa-dialog, wa-dropdown, script, style, .wa-visually-hidden")
		) {
			return false;
		}
		return normalizedText(el) === label;
	});
	const deepest = matches.filter(
		(el) => !matches.some((other) => other !== el && el.contains(other)),
	);
	return deepest[0] ?? null;
}

function resolveColor(cssValue: string): string {
	const probe = document.createElement("div");
	probe.style.color = cssValue;
	document.body.append(probe);
	const resolved = getComputedStyle(probe).color;
	probe.remove();
	return resolved;
}

function colorToRgb(cssColor: string): [number, number, number] {
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d");
	if (!ctx) return [0, 0, 0];
	ctx.fillStyle = resolveColor(cssColor);
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
	return [r ?? 0, g ?? 0, b ?? 0];
}

function colorDistance(
	a: [number, number, number],
	b: [number, number, number],
): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function splitShadowLayers(boxShadow: string): string[] {
	if (!boxShadow || boxShadow === "none") return [];
	const layers: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < boxShadow.length; i += 1) {
		const char = boxShadow[i];
		if (char === "(") depth += 1;
		else if (char === ")") depth -= 1;
		else if (char === "," && depth === 0) {
			layers.push(boxShadow.slice(start, i).trim());
			start = i + 1;
		}
	}
	layers.push(boxShadow.slice(start).trim());
	return layers.filter(Boolean);
}

function maxShadowBlurPx(boxShadow: string): number {
	const layers = splitShadowLayers(boxShadow);
	let maxBlur = 0;
	for (const layer of layers) {
		const stripped = layer
			.replace(/rgba?\([^)]*\)|color\([^)]*\)|oklab\([^)]*\)/gi, "")
			.trim();
		const lengths = stripped.match(/-?\d*\.?\d+px/g) ?? [];
		const blur = lengths[2] ? Number.parseFloat(lengths[2]) : 0;
		maxBlur = Math.max(maxBlur, blur);
	}
	return maxBlur;
}

function setTheme(mode: "light" | "dark"): void {
	document.documentElement.classList.remove("wa-light", "wa-dark");
	document.documentElement.classList.add(
		mode === "dark" ? "wa-dark" : "wa-light",
	);
}

function standaloneEditButton(card: PlanuEventCard): HTMLElement | null {
	return (
		[
			...(card.shadowRoot?.querySelectorAll<HTMLElement>("wa-button") ?? []),
		].find((button) => /^Edit\b/.test(normalizedText(button))) ?? null
	);
}

function menuEditItem(card: PlanuEventCard): HTMLElement | null {
	return (
		card.shadowRoot?.querySelector<HTMLElement>(
			'wa-dropdown > wa-dropdown-item[value="edit"]',
		) ?? null
	);
}

function menuTrigger(card: PlanuEventCard): HTMLElement | null {
	return (
		card.shadowRoot?.querySelector<HTMLElement>(
			'wa-dropdown [slot="trigger"]',
		) ?? null
	);
}

beforeAll(async () => {
	await document.fonts.ready;
});

afterEach(() => {
	document.body.replaceChildren();
	setTheme("light");
});

// ── 1. Visible brand-coloured "Next up" marker, aria-hidden, above title ─────

test("la tarjeta destacada muestra la marca «Next up» visible, en color de marca, aria-hidden y encima del título; las compactas no", async () => {
	const container = createContainer(560);
	const featured = await mountCard(container, makeEvent(), false);
	const compact = await mountCard(container, makeEvent({ id: "e2" }), true);

	const marker = findMarker(featured, "Next up");
	const h3 = featured.shadowRoot?.querySelector<HTMLElement>("h3") ?? null;
	const markerStyle = marker ? getComputedStyle(marker) : null;
	const markerRect = marker?.getBoundingClientRect();
	const titleRect = h3?.getBoundingClientRect();

	expect(isVisibleElement(marker)).toBe(true);
	expect(marker?.closest('[aria-hidden="true"]')).not.toBeNull();
	expect(h3?.closest('[aria-hidden="true"]')).toBeNull();
	expect(marker?.tagName).not.toMatch(/^H[1-6]$/);
	expect(marker?.tabIndex ?? 0).toBeLessThan(0);

	// Positioned above the title both in DOM order and visually.
	expect(
		Boolean(
			marker &&
				h3 &&
				(marker.compareDocumentPosition(h3) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
					0,
		),
	).toBe(true);
	expect(markerRect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
		(titleRect?.top ?? 0) + 1,
	);

	// Brand-coloured badge matching the approved design tokens.
	expect(markerStyle?.backgroundColor).toBe(
		resolveColor("var(--wa-color-brand-fill-loud)"),
	);
	expect(markerStyle?.color).toBe(
		resolveColor("var(--wa-color-brand-on-loud)"),
	);

	// Compact cards have no "Next up" marker.
	expect(findMarker(compact, "Next up")).toBeNull();
});

test("en planu-event-groups sólo la tarjeta de «Next up» lleva la marca y coincide con el encabezado", async () => {
	const container = createContainer(560);
	new ContextProvider(container, { context: userContext, initialValue: OWNER });
	const groups = document.createElement(
		"planu-event-groups",
	) as PlanuEventGroups;
	groups.sections = {
		next: makeEvent({ id: "next-1", title: "Siguiente" }),
		byMonth: [
			{
				month: new Date(2026, 11),
				events: [makeEvent({ id: "up-1", title: "Próximo" })],
			},
		],
		anytime: [
			{
				event: makeEvent({ id: "end-1", title: "Acaba pronto" }),
				daysLeft: 2,
			},
		],
		undated: [
			makeEvent({
				id: "und-1",
				title: "Sin fecha",
				startDate: null,
				endDate: null,
			}),
		],
		past: [
			makeEvent({
				id: "past-1",
				title: "Pasado",
				startDate: new Date(2025, 4, 1, 18, 0),
				endDate: new Date(2025, 4, 1, 20, 0),
			}),
		],
	};
	groups.narrowed = true;
	container.append(groups);
	await groups.updateComplete;
	const cards = [
		...(groups.shadowRoot?.querySelectorAll<PlanuEventCard>(
			"planu-event-card",
		) ?? []),
	];
	await Promise.all(cards.map((card) => settleCard(card)));

	const headingText = normalizedText(groups.shadowRoot?.querySelector("h2"));
	const nextCard = cards.find((card) => card.event.id === "next-1");
	const otherCards = cards.filter((card) => card.event.id !== "next-1");
	const nextMarker = nextCard ? findMarker(nextCard, headingText) : null;

	expect(headingText).toBe("Next up");
	expect(nextCard?.hasAttribute("compact")).toBe(false);
	expect(isVisibleElement(nextMarker)).toBe(true);
	expect(nextMarker?.closest('[aria-hidden="true"]')).not.toBeNull();
	expect(otherCards.length).toBe(4);
	expect(otherCards.map((card) => findMarker(card, headingText))).toEqual([
		null,
		null,
		null,
		null,
	]);
});

// ── 2. Brand-tinted border & stronger shadow than compact cards ──────────────

test("la tarjeta destacada tiene borde teñido de marca y sombra más fuerte que las compactas", async () => {
	const container = createContainer(560);
	const featured = await mountCard(container, makeEvent(), false);
	const compact = await mountCard(container, makeEvent({ id: "e2" }), true);

	const featuredWaCard = featured.shadowRoot?.querySelector("wa-card");
	const compactWaCard = compact.shadowRoot?.querySelector("wa-card");
	const featuredStyle = featuredWaCard
		? getComputedStyle(featuredWaCard)
		: null;
	const compactStyle = compactWaCard ? getComputedStyle(compactWaCard) : null;

	const brandRgb = colorToRgb("var(--wa-color-brand-border-normal)");
	const featuredBorderRgb = colorToRgb(featuredStyle?.borderTopColor ?? "");
	const compactBorderRgb = colorToRgb(compactStyle?.borderTopColor ?? "");

	expect(featuredStyle?.borderTopColor).not.toBe(compactStyle?.borderTopColor);
	expect(colorDistance(featuredBorderRgb, brandRgb)).toBeLessThan(
		colorDistance(compactBorderRgb, brandRgb),
	);

	const featuredShadow = featuredStyle?.boxShadow ?? "none";
	const compactShadow = compactStyle?.boxShadow ?? "none";
	const featuredLayers = splitShadowLayers(featuredShadow).length;
	const compactLayers = splitShadowLayers(compactShadow).length;
	const featuredBlur = maxShadowBlurPx(featuredShadow);
	const compactBlur = maxShadowBlurPx(compactShadow);

	expect(featuredShadow).not.toBe("none");
	expect(featuredShadow).not.toBe(compactShadow);
	expect(featuredLayers > compactLayers || featuredBlur > compactBlur).toBe(
		true,
	);
});

// ── 3. Date block colours: loud brand for single/range; keep end-only/undated ─

test("el bloque de fecha destacado usa relleno brand loud en día único y en rango; las compactas siguen en quiet", async () => {
	const container = createContainer(560);
	const loudBg = resolveColor("var(--wa-color-brand-fill-loud)");
	const loudFg = resolveColor("var(--wa-color-brand-on-loud)");
	const quietBg = resolveColor("var(--wa-color-brand-fill-quiet)");
	const quietFg = resolveColor("var(--wa-color-brand-on-quiet)");

	const variants = [
		{
			label: "single day",
			stored: makeEvent({
				id: "v-single",
				startDate: new Date(2026, 4, 14, 20, 30),
				endDate: new Date(2026, 4, 14, 22, 30),
			}),
		},
		{
			label: "same-month range",
			stored: makeEvent({
				id: "v-range-same",
				startDate: new Date(2026, 5, 12),
				endDate: new Date(2026, 5, 15),
				allDay: true,
			}),
		},
		{
			label: "cross-month range",
			stored: makeEvent({
				id: "v-range-cross",
				startDate: new Date(2026, 4, 28),
				endDate: new Date(2026, 5, 3),
				allDay: true,
			}),
		},
	];

	for (const { label, stored } of variants) {
		const featured = await mountCard(container, stored, false);
		const compact = await mountCard(container, stored, true);
		const fBlock =
			featured.shadowRoot?.querySelector<HTMLElement>(".date-block");
		const cBlock =
			compact.shadowRoot?.querySelector<HTMLElement>(".date-block");
		const fStyle = fBlock ? getComputedStyle(fBlock) : null;
		const cStyle = cBlock ? getComputedStyle(cBlock) : null;

		expect(fStyle?.backgroundColor, label).toBe(loudBg);
		expect(fStyle?.color, label).toBe(loudFg);
		expect(cStyle?.backgroundColor, label).toBe(quietBg);
		expect(cStyle?.color, label).toBe(quietFg);

		featured.remove();
		compact.remove();
	}
});

test("en la tarjeta destacada, solo-fin y sin-fecha conservan sus propios colores", async () => {
	const container = createContainer(560);
	const loudBg = resolveColor("var(--wa-color-brand-fill-loud)");

	const endOnly = await mountCard(
		container,
		makeEvent({
			id: "end-only",
			startDate: null,
			endDate: new Date(2026, 4, 30),
			allDay: true,
		}),
		false,
	);
	const endBlock =
		endOnly.shadowRoot?.querySelector<HTMLElement>(".date-block");
	const endStyle = endBlock ? getComputedStyle(endBlock) : null;

	expect(endBlock?.classList.contains("is-end-only")).toBe(true);
	expect(endStyle?.backgroundColor).toBe(
		resolveColor("var(--wa-color-warning-fill-quiet)"),
	);
	expect(endStyle?.color).toBe(
		resolveColor("var(--wa-color-warning-on-quiet)"),
	);
	expect(endStyle?.backgroundColor).not.toBe(loudBg);

	const undated = await mountCard(
		container,
		makeEvent({
			id: "undated",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		false,
	);
	const undatedBlock =
		undated.shadowRoot?.querySelector<HTMLElement>(".date-block");
	const undatedStyle = undatedBlock ? getComputedStyle(undatedBlock) : null;

	expect(undatedBlock?.classList.contains("is-undated")).toBe(true);
	expect(undatedStyle?.backgroundColor).toBe(
		resolveColor("var(--wa-color-neutral-fill-quiet)"),
	);
	expect(undatedStyle?.color).toBe(
		resolveColor("var(--wa-color-neutral-on-quiet)"),
	);
	expect(undatedStyle?.borderTopStyle).toBe("dashed");
	expect(undatedStyle?.backgroundColor).not.toBe(loudBg);
});

// ── 4. Cover sizing across container widths & coverless card ─────────────────

test("la portada destacada es 16/9 en estrecho y más ancha que la compacta en medio (13.75rem) y ancho (20.5rem)", async () => {
	const container = createContainer(340);
	const stored = makeEvent({ imageUrl: COVER_SVG });
	const featured = await mountCard(container, stored, false);
	const compact = await mountCard(container, stored, true);

	const fImg = featured.shadowRoot?.querySelector<HTMLImageElement>("img");
	const cImg = compact.shadowRoot?.querySelector<HTMLImageElement>("img");

	// Container is 340px including 16px padding on each side → 308px inner width (< 460px).
	expect(fImg ? getComputedStyle(fImg).aspectRatio : "").toBe("16 / 9");
	expect(cImg ? getComputedStyle(cImg).aspectRatio : "").toBe("16 / 7");

	// Medium: 560px inner width (container 592px with 16px*2 padding).
	await resizeContainer(container, 592, [featured, compact]);
	const fMedWidth = fImg?.getBoundingClientRect().width ?? 0;
	const cMedWidth = cImg?.getBoundingClientRect().width ?? 0;
	const remPx = Number.parseFloat(
		getComputedStyle(document.documentElement).fontSize,
	);

	expect(fMedWidth).toBeGreaterThan(cMedWidth);
	expect(Math.abs(fMedWidth - 13.75 * remPx)).toBeLessThanOrEqual(4);
	expect(Math.abs(cMedWidth - 11.25 * remPx)).toBeLessThanOrEqual(4);

	// Wide: 900px inner width (container 932px with 16px*2 padding).
	await resizeContainer(container, 932, [featured, compact]);
	const fWideWidth = fImg?.getBoundingClientRect().width ?? 0;
	const cWideWidth = cImg?.getBoundingClientRect().width ?? 0;

	expect(fWideWidth).toBeGreaterThan(cWideWidth);
	expect(Math.abs(fWideWidth - 20.5 * remPx)).toBeLessThanOrEqual(4);
	expect(Math.abs(cWideWidth - 16 * remPx)).toBeLessThanOrEqual(4);
});

test("sin portada, la tarjeta destacada mantiene énfasis, marca, descripción y sin desbordar en todos los anchos", async () => {
	const container = createContainer(340);
	const featured = await mountCard(
		container,
		makeEvent({ imageUrl: "" }),
		false,
	);
	const compact = await mountCard(
		container,
		makeEvent({ id: "e2", imageUrl: "" }),
		true,
	);

	for (const width of [340, 592, 932]) {
		await resizeContainer(container, width, [featured, compact]);
		const marker = findMarker(featured, "Next up");
		const dateBlock =
			featured.shadowRoot?.querySelector<HTMLElement>(".date-block");
		const waCard = featured.shadowRoot?.querySelector("wa-card");
		const compactWaCard = compact.shadowRoot?.querySelector("wa-card");
		const desc = featured.shadowRoot?.querySelector(".description");

		expect(featured.shadowRoot?.querySelector("img"), `${width}px`).toBeNull();
		expect(isVisibleElement(marker), `${width}px`).toBe(true);
		expect(isVisibleElement(desc), `${width}px`).toBe(true);
		expect(
			dateBlock ? getComputedStyle(dateBlock).backgroundColor : "",
			`${width}px`,
		).toBe(resolveColor("var(--wa-color-brand-fill-loud)"));
		expect(
			waCard ? getComputedStyle(waCard).borderTopColor : "",
			`${width}px`,
		).not.toBe(
			compactWaCard ? getComputedStyle(compactWaCard).borderTopColor : "",
		);
		expect(featured.scrollWidth, `${width}px`).toBeLessThanOrEqual(
			featured.clientWidth + 1,
		);
	}
});

// ── 5. Shared typography, no actions menu and keyboard usability ─────────────

test("la tarjeta destacada comparte tipografía con la compacta, no tiene menú de acciones y es usable con teclado", async () => {
	const container = createContainer(560);
	const stored = makeEvent({ imageUrl: COVER_SVG });
	const featured = await mountCard(container, stored, false);
	const compact = await mountCard(container, stored, true);

	const fH3 = featured.shadowRoot?.querySelector<HTMLElement>("h3");
	const cH3 = compact.shadowRoot?.querySelector<HTMLElement>("h3");
	const fBody = featured.shadowRoot?.querySelector<HTMLElement>("wa-card");
	const cBody = compact.shadowRoot?.querySelector<HTMLElement>("wa-card");

	expect(fH3 ? getComputedStyle(fH3).fontFamily : "").toBe(
		cH3 ? getComputedStyle(cH3).fontFamily : "",
	);
	expect(fBody ? getComputedStyle(fBody).fontFamily : "").toBe(
		cBody ? getComputedStyle(cBody).fontFamily : "",
	);

	// Neither featured nor compact cards show action buttons or a dropdown menu (HU-1141).
	expect(standaloneEditButton(featured)).toBeNull();
	expect(standaloneEditButton(compact)).toBeNull();
	expect(menuEditItem(featured)).toBeNull();
	expect(menuEditItem(compact)).toBeNull();
	expect(menuTrigger(featured)).toBeNull();
	expect(menuTrigger(compact)).toBeNull();
	expect(featured.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
	expect(compact.shadowRoot?.querySelector("wa-dropdown")).toBeNull();
	expect(featured.shadowRoot?.querySelectorAll("button").length ?? 0).toBe(0);
	expect(compact.shadowRoot?.querySelectorAll("button").length ?? 0).toBe(0);

	// Keyboard focus reaches the primary link.
	const openLink =
		featured.shadowRoot?.querySelector<HTMLAnchorElement>("a.open");
	openLink?.focus();
	expect(featured.shadowRoot?.activeElement).toBe(openLink);
});

// ── 6. Axe WCAG 2.1 AA in light and dark themes ──────────────────────────────

test("la tarjeta destacada no tiene violaciones de axe en claro ni en oscuro (con/sin portada y variantes de fecha)", async () => {
	const container = createContainer(592);
	await mountCard(
		container,
		makeEvent({ id: "a-cover", imageUrl: COVER_SVG }),
		false,
	);
	await mountCard(
		container,
		makeEvent({
			id: "a-nocover-range",
			imageUrl: "",
			startDate: new Date(2026, 4, 28),
			endDate: new Date(2026, 5, 3),
			allDay: true,
		}),
		false,
	);
	await mountCard(
		container,
		makeEvent({
			id: "a-end-only",
			startDate: null,
			endDate: new Date(2026, 4, 30),
			allDay: true,
		}),
		false,
	);
	await mountCard(
		container,
		makeEvent({
			id: "a-undated",
			startDate: null,
			endDate: null,
			allDay: true,
		}),
		false,
	);

	// Check the marker exists so axe actually scans the highlighted state.
	const cards = [
		...container.querySelectorAll<PlanuEventCard>("planu-event-card"),
	];
	expect(
		cards.map((card) => isVisibleElement(findMarker(card, "Next up"))),
	).toEqual([true, true, true, true]);

	const lightScan = await axe.run(container, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(lightScan.violations.map(({ id }) => id)).toEqual([]);

	setTheme("dark");
	await Promise.all(cards.map((card) => settleCard(card)));
	const darkScan = await axe.run(container, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(darkScan.violations.map(({ id }) => id)).toEqual([]);
});
