// Load the app theme so surface, brand, neutral and text tokens resolve to
// real Web Awesome values when measuring layout, typography and axe contrast.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";
import "./event-groups.js";
import type { PlanuEventGroups } from "./event-groups.js";

// HU-1456: "Next up" (non-compact planu-event-card) shows the date as the
// protagonist without a wa-card box: relative line, display weekday + day
// number, single stretched h3 link, location + month (with year only when not
// current), optional multi-day range below, optional photo above, no
// description/tags/featured-mark/More information button.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const NOW = new Date(2026, 4, 14, 10, 0); // Thursday, May 14, 2026 10:00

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
	uid = "u1",
): Promise<PlanuEventCard> {
	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.compact = compact;
	card.event = stored;
	(card as unknown as { user: unknown }).user = { ...OWNER, uid };
	container.append(card);
	await settleCard(card);
	return card;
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

function setTheme(mode: "light" | "dark"): void {
	document.documentElement.classList.remove("wa-light", "wa-dark");
	document.documentElement.classList.add(
		mode === "dark" ? "wa-dark" : "wa-light",
	);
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

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	vi.useRealTimers();
	document.body.replaceChildren();
	setTheme("light");
});

// ── 1. No card box, no badge, no description, no tags, no info button ───────

test("lo próximo se muestra sin caja wa-card, sin insignia, sin descripción, sin etiquetas ni botón de más información; las compactas no cambian", async () => {
	const container = createContainer(560);
	const stored = makeEvent({ infoUrl: "https://example.com/info" });
	const featured = await mountCard(container, stored, false);
	const compact = await mountCard(
		container,
		makeEvent({ id: "e2", infoUrl: "https://example.com/info" }),
		true,
	);

	expect(featured.shadowRoot?.querySelector("wa-card")).toBeNull();
	expect(featured.shadowRoot?.querySelector(".featured-mark")).toBeNull();
	expect(featured.shadowRoot?.querySelector(".date-block")).toBeNull();
	expect(featured.shadowRoot?.querySelector(".description")).toBeNull();
	expect(featured.shadowRoot?.querySelector(".tags")).toBeNull();
	expect(featured.shadowRoot?.querySelector("[data-info-url]")).toBeNull();
	expect(normalizedText(featured.shadowRoot?.host)).not.toContain(
		"MARKER_DESC_FEATURED",
	);
	expect(featured.shadowRoot?.textContent ?? "").not.toContain(
		"MARKER_DESC_FEATURED",
	);
	expect(featured.shadowRoot?.textContent ?? "").not.toContain("música");
	expect(featured.shadowRoot?.textContent ?? "").not.toContain("Next up");

	// Compact cards stay unchanged: wa-card, date-block and tags remain.
	expect(compact.shadowRoot?.querySelector("wa-card")).not.toBeNull();
	expect(compact.shadowRoot?.querySelector(".date-block")).not.toBeNull();
	expect(compact.shadowRoot?.querySelectorAll(".tags li").length).toBe(2);
});

// ── 2. Relative line: Today, Tomorrow, In N days, with/without time ─────────

test("la línea relativa muestra Today, Tomorrow o In N days y añade la hora sólo cuando el plan tiene hora", async () => {
	const container = createContainer(560);

	const todayTimed = await mountCard(
		container,
		makeEvent({
			id: "t1",
			startDate: new Date(2026, 4, 14, 20, 30),
			endDate: new Date(2026, 4, 14, 22, 30),
			allDay: false,
		}),
		false,
	);
	const todayTimedText = normalizedText(
		todayTimed.shadowRoot?.querySelector(".relative"),
	);
	expect(todayTimedText).toMatch(/^Today\s*·\s*(8:30\s*PM|20:30)$/i);

	const todayAllDay = await mountCard(
		container,
		makeEvent({
			id: "t2",
			startDate: new Date(2026, 4, 14, 0, 0),
			endDate: new Date(2026, 4, 14, 0, 0),
			allDay: true,
		}),
		false,
	);
	expect(
		normalizedText(todayAllDay.shadowRoot?.querySelector(".relative")),
	).toBe("Today");

	const tomorrowTimed = await mountCard(
		container,
		makeEvent({
			id: "t3",
			startDate: new Date(2026, 4, 15, 19, 0),
			endDate: new Date(2026, 4, 15, 21, 0),
			allDay: false,
		}),
		false,
	);
	expect(
		normalizedText(tomorrowTimed.shadowRoot?.querySelector(".relative")),
	).toMatch(/^Tomorrow\s*·\s*(7:00\s*PM|19:00)$/i);

	const inDaysAllDay = await mountCard(
		container,
		makeEvent({
			id: "t4",
			startDate: new Date(2026, 4, 19, 0, 0),
			endDate: new Date(2026, 4, 19, 0, 0),
			allDay: true,
		}),
		false,
	);
	expect(
		normalizedText(inDaysAllDay.shadowRoot?.querySelector(".relative")),
	).toBe("In 5 days");

	const inDaysTimed = await mountCard(
		container,
		makeEvent({
			id: "t5",
			startDate: new Date(2026, 4, 19, 18, 15),
			endDate: new Date(2026, 4, 19, 20, 0),
			allDay: false,
		}),
		false,
	);
	expect(
		normalizedText(inDaysTimed.shadowRoot?.querySelector(".relative")),
	).toMatch(/^In 5 days\s*·\s*(6:15\s*PM|18:15)$/i);
});

// ── 3. Display date: weekday + day number in display size, then h3, then .where

test("muestra día de la semana y número en tamaño grande, título y lugar con mes (año sólo si es otro año)", async () => {
	const container = createContainer(560);
	const sameYear = await mountCard(
		container,
		makeEvent({
			id: "same-year",
			startDate: new Date(2026, 4, 14, 20, 30),
			endDate: new Date(2026, 4, 14, 22, 30),
			location: "MARKER_LOC_SAME_YEAR",
		}),
		false,
	);

	const displayDate =
		sameYear.shadowRoot?.querySelector<HTMLElement>(".display-date");
	const weekday = sameYear.shadowRoot?.querySelector<HTMLElement>(
		".display-date .weekday",
	);
	const dayNumber = sameYear.shadowRoot?.querySelector<HTMLElement>(
		".display-date .day-number",
	);
	const h3 = sameYear.shadowRoot?.querySelector<HTMLElement>("h3");
	const where = sameYear.shadowRoot?.querySelector<HTMLElement>(".where");

	expect(isVisibleElement(displayDate)).toBe(true);
	expect(displayDate?.closest('[aria-hidden="true"]')).toBeNull();
	expect(normalizedText(weekday)).toBe("Thursday");
	expect(normalizedText(dayNumber)).toBe("14");
	expect(weekday ? getComputedStyle(weekday).whiteSpace : "").toBe("nowrap");
	expect(dayNumber ? getComputedStyle(dayNumber).whiteSpace : "").toBe(
		"nowrap",
	);

	const numberFontSize = dayNumber
		? Number.parseFloat(getComputedStyle(dayNumber).fontSize)
		: 0;
	const titleFontSize = h3
		? Number.parseFloat(getComputedStyle(h3).fontSize)
		: 0;
	expect(numberFontSize).toBeGreaterThan(titleFontSize);

	// Order in DOM: .relative -> .display-date -> h3 -> .where
	const relative = sameYear.shadowRoot?.querySelector<HTMLElement>(".relative");
	expect(
		Boolean(
			relative &&
				displayDate &&
				(relative.compareDocumentPosition(displayDate) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
					0,
		),
	).toBe(true);
	expect(
		Boolean(
			displayDate &&
				h3 &&
				(displayDate.compareDocumentPosition(h3) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
					0,
		),
	).toBe(true);
	expect(
		Boolean(
			h3 &&
				where &&
				(h3.compareDocumentPosition(where) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
					0,
		),
	).toBe(true);

	// Current year: month without year.
	const whereText = normalizedText(where);
	expect(whereText).toContain("MARKER_LOC_SAME_YEAR");
	expect(whereText).toMatch(/\bMay\b/i);
	expect(whereText).not.toContain("2026");

	// Different year: month WITH year.
	const nextYear = await mountCard(
		container,
		makeEvent({
			id: "next-year",
			startDate: new Date(2027, 0, 10, 19, 0),
			endDate: new Date(2027, 0, 10, 21, 0),
			location: "MARKER_LOC_NEXT_YEAR",
		}),
		false,
	);
	const nextWhere = normalizedText(
		nextYear.shadowRoot?.querySelector(".where"),
	);
	expect(nextWhere).toContain("MARKER_LOC_NEXT_YEAR");
	expect(nextWhere).toMatch(/\bJanuary\b/i);
	expect(nextWhere).toContain("2027");
});

// ── 4. Multi-day range & already in progress ────────────────────────────────

test("un plan de varios días muestra el primer día en grande y el rango completo debajo; uno de un solo día no lo repite", async () => {
	const container = createContainer(560);
	const multiDay = await mountCard(
		container,
		makeEvent({
			id: "multi",
			startDate: new Date(2026, 4, 16),
			endDate: new Date(2026, 4, 18),
			allDay: true,
			location: "Recinto ferial",
		}),
		false,
	);
	const singleDay = await mountCard(
		container,
		makeEvent({
			id: "single",
			startDate: new Date(2026, 4, 16),
			endDate: new Date(2026, 4, 16),
			allDay: true,
			location: "Recinto ferial",
		}),
		false,
	);

	expect(
		normalizedText(
			multiDay.shadowRoot?.querySelector(".display-date .weekday"),
		),
	).toBe("Saturday");
	expect(
		normalizedText(
			multiDay.shadowRoot?.querySelector(".display-date .day-number"),
		),
	).toBe("16");

	const multiText = normalizedText(multiDay.shadowRoot?.host);
	const multiShadowText =
		multiDay.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
	expect(multiText).toBe("");
	expect(multiShadowText).toMatch(/May 16, 2026\s*[–-]\s*May 18, 2026/);

	// Single day does not repeat the full formatted date string.
	const singleShadowText =
		singleDay.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";
	expect(singleShadowText).not.toMatch(/May 16, 2026/);
});

test("un plan ya empezado que sigue en curso hoy se lee como Today sin hora", async () => {
	const container = createContainer(560);
	const inProgress = await mountCard(
		container,
		makeEvent({
			id: "in-progress",
			startDate: new Date(2026, 4, 12, 10, 0),
			endDate: new Date(2026, 4, 16, 20, 0),
			allDay: false,
		}),
		false,
	);

	expect(
		normalizedText(inProgress.shadowRoot?.querySelector(".relative")),
	).toBe("Today");
	expect(
		normalizedText(
			inProgress.shadowRoot?.querySelector(".display-date .day-number"),
		),
	).toBe("12");
});

// ── 5. Photo & placeholder stay above the block ─────────────────────────────

test("la foto y su marcador de error se mantienen encima del bloque", async () => {
	const container = createContainer(560);
	const card = await mountCard(
		container,
		makeEvent({ id: "photo", imageUrl: COVER_SVG }),
		false,
	);

	const img = card.shadowRoot?.querySelector<HTMLImageElement>("img");
	const relative = card.shadowRoot?.querySelector<HTMLElement>(".relative");
	expect(isVisibleElement(img)).toBe(true);
	expect(img?.getBoundingClientRect().bottom ?? Infinity).toBeLessThanOrEqual(
		(relative?.getBoundingClientRect().top ?? 0) + 1,
	);

	// Failed cover shows neutral placeholder above the block.
	img?.dispatchEvent(new globalThis.Event("error"));
	await card.updateComplete;
	const placeholder =
		card.shadowRoot?.querySelector<HTMLElement>(".cover-placeholder");
	expect(card.shadowRoot?.querySelector("img")).toBeNull();
	expect(placeholder).not.toBeNull();
	expect(
		placeholder?.getBoundingClientRect().bottom ?? Infinity,
	).toBeLessThanOrEqual((relative?.getBoundingClientRect().top ?? 0) + 1);
});

// ── 6. Single stretched link covering the whole block, focusEntry & extras ──

test("todo el bloque abre el plan mediante un único enlace con el nombre del plan y conserva foco, rol, plan y nota", async () => {
	const container = createContainer(560);
	const card = await mountCard(
		container,
		makeEvent({
			id: "e-next",
			title: "Noche de jazz",
			imageUrl: COVER_SVG,
			memberIds: ["u1", "u2"],
			roles: { u2: "editor" },
			kind: "window",
			startDate: new Date(2026, 4, 15),
			endDate: new Date(2026, 4, 18),
			allDay: true,
			plannedAt: new Date(2026, 4, 16, 19, 30),
		}),
		false,
		"u2",
	);
	card.note = "3 days left";
	await settleCard(card);

	const links = [
		...(card.shadowRoot?.querySelectorAll<HTMLAnchorElement>("a") ?? []),
	];
	expect(links).toHaveLength(1);
	expect(links[0]?.classList.contains("open")).toBe(true);
	expect(normalizedText(links[0])).toBe("Noche de jazz");
	expect(links[0]?.getAttribute("href")).toBe("/app/events/e-next");
	expect(card.shadowRoot?.querySelectorAll("button, wa-button")).toHaveLength(
		0,
	);

	// Role badge, concrete plan line and note stay visible.
	expect(normalizedText(card.shadowRoot?.querySelector("wa-badge"))).toBe(
		"Shared: you can edit",
	);
	expect(card.shadowRoot?.querySelector("[data-plan]")).not.toBeNull();
	expect(normalizedText(card.shadowRoot?.querySelector(".note"))).toBe(
		"3 days left",
	);

	// Whole block opens the plan through that one link.
	const navigations: unknown[] = [];
	card.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);
	for (const selector of [
		"img",
		".relative",
		".display-date",
		"h3",
		".where",
	]) {
		const target = card.shadowRoot?.querySelector(selector);
		const hit = hitInsideCard(card, target);
		expect(hit?.closest("a.open"), selector).not.toBeNull();
		(hit?.closest("a.open") as HTMLElement | null)?.click();
	}
	expect(navigations).toEqual([
		{ path: "/app/events/e-next" },
		{ path: "/app/events/e-next" },
		{ path: "/app/events/e-next" },
		{ path: "/app/events/e-next" },
		{ path: "/app/events/e-next" },
	]);

	// focusEntry moves keyboard focus to a.open.
	card.focusEntry();
	expect(card.shadowRoot?.activeElement).toBe(links[0]);
});

// ── 7. Groups integration: visually hidden h2, no help text ─────────────────

test("en planu-event-groups, la sección Next up oculta el título visualmente pero lo mantiene accesible y sin texto de ayuda", async () => {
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
		anytime: [],
		undated: [],
		past: [],
	};
	container.append(groups);
	await groups.updateComplete;

	const nextSection = groups.shadowRoot?.querySelector("section.next");
	const nextHeading = nextSection?.querySelector("h2");
	expect(normalizedText(nextHeading)).toBe("Next up");
	expect(nextHeading?.classList.contains("wa-visually-hidden")).toBe(true);
	expect(nextHeading?.getAttribute("aria-hidden")).toBeNull();
	expect(nextHeading?.getAttribute("aria-describedby")).toBeNull();
	expect(nextSection?.querySelector(".group-help")).toBeNull();
});

// ── 8. 320 px layout & Axe WCAG 2.1 AA in light and dark ────────────────────

test("a 320 px no hay scroll horizontal ni roturas raras en la fecha", async () => {
	const container = createContainer(320);
	const card = await mountCard(
		container,
		makeEvent({
			id: "narrow",
			startDate: new Date(2026, 4, 20, 20, 30), // Wednesday
			endDate: new Date(2026, 4, 20, 22, 30),
			imageUrl: COVER_SVG,
		}),
		false,
	);

	expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
	expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);

	const weekday = card.shadowRoot?.querySelector<HTMLElement>(
		".display-date .weekday",
	);
	const dayNumber = card.shadowRoot?.querySelector<HTMLElement>(
		".display-date .day-number",
	);
	expect(weekday).not.toBeNull();
	expect(dayNumber).not.toBeNull();
	expect(weekday ? getComputedStyle(weekday).whiteSpace : "").toBe("nowrap");
	expect(dayNumber ? getComputedStyle(dayNumber).whiteSpace : "").toBe(
		"nowrap",
	);
});

test("lo próximo no tiene violaciones de axe en claro ni en oscuro", async () => {
	const container = createContainer(592);
	await mountCard(
		container,
		makeEvent({ id: "a-cover", imageUrl: COVER_SVG }),
		false,
	);
	await mountCard(
		container,
		makeEvent({
			id: "a-multiday",
			imageUrl: "",
			startDate: new Date(2026, 4, 16),
			endDate: new Date(2026, 4, 18),
			allDay: true,
		}),
		false,
	);
	await mountCard(
		container,
		makeEvent({
			id: "a-in-progress",
			startDate: new Date(2026, 4, 12, 10, 0),
			endDate: new Date(2026, 4, 16, 20, 0),
			allDay: false,
			memberIds: ["u1", "u2"],
			roles: { u2: "viewer" },
		}),
		false,
		"u2",
	);

	const cards = [
		...container.querySelectorAll<PlanuEventCard>("planu-event-card"),
	];
	expect(
		cards.every((c) => c.shadowRoot?.querySelector(".display-date") !== null),
	).toBe(true);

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
