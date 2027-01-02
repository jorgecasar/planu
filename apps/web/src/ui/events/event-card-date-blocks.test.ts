// Load the app theme so borders, neutral tokens, typography and narrow
// container sizing are measured with real Web Awesome values.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { afterEach, beforeAll, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-971: date block variants of the event card (.date-block.is-range,
// .is-end-only, .is-undated) with aria-hidden preserved and no clipping or
// overflow inside a narrow 320 px container.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Taller de cerámica",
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

const nextFrame = (): Promise<void> =>
	new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function mountInContainer(
	stored: StoredEvent,
	widthPx = 340,
	compact = true,
): Promise<{
	container: HTMLDivElement;
	card: PlanuEventCard;
	block: HTMLElement | null;
}> {
	const container = document.createElement("div");
	container.style.boxSizing = "border-box";
	container.style.inlineSize = `${widthPx}px`;
	container.style.padding = "0";
	container.style.border = "0";
	document.body.append(container);

	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.compact = compact;
	card.event = stored;
	(card as unknown as { user: unknown }).user = { uid: "u1" };
	container.append(card);
	await card.updateComplete;
	await nextFrame();
	await nextFrame();

	const block =
		card.shadowRoot?.querySelector<HTMLElement>(".date-block") ?? null;
	return { container, card, block };
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function resolveColor(cssValue: string): string {
	const probe = document.createElement("div");
	probe.style.color = cssValue;
	document.body.append(probe);
	const resolved = getComputedStyle(probe).color;
	probe.remove();
	return resolved;
}

/** Bounding rect of the first visible match inside `root`, without assuming inner class names. */
function textRect(root: Element | null, pattern: RegExp): DOMRect | null {
	if (!root) return null;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		const value = node.textContent ?? "";
		const match = pattern.exec(value);
		if (!match) continue;
		const parent = node.parentElement;
		// Prefer the element's layout box when it only wraps this token so tight
		// line-height (e.g. 1.05) does not report font-metric overlap.
		if (parent && parent !== root && value.trim() === match[0].trim()) {
			const box = parent.getBoundingClientRect();
			if (box.width > 0 && box.height > 0) return box;
		}
		const range = document.createRange();
		range.setStart(node, match.index);
		range.setEnd(node, match.index + match[0].length);
		const rect = range.getBoundingClientRect();
		if (rect.width > 0 && rect.height > 0) return rect;
	}
	return null;
}

/** Max right overflow of any rendered text inside `root` relative to `root`'s outer right edge. */
function maxTextRightOverflow(root: HTMLElement): number {
	const rootRight = root.getBoundingClientRect().right;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	let maxOverflow = 0;
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (!node.textContent?.trim()) continue;
		const range = document.createRange();
		range.selectNodeContents(node);
		for (const rect of range.getClientRects()) {
			if (rect.width === 0 || rect.height === 0) continue;
			maxOverflow = Math.max(maxOverflow, rect.right - rootRight);
		}
	}
	return maxOverflow;
}

beforeAll(async () => {
	await document.fonts.ready;
});

afterEach(() => {
	document.body.replaceChildren();
});

// ── Multi-day ranges (.is-range) ─────────────────────────────────────────────

test("un periodo de varios días en el mismo mes y año muestra «12–15» con raya corta y el mes una sola vez", async () => {
	const { block } = await mountInContainer(
		makeEvent({
			startDate: new Date(2026, 5, 12),
			endDate: new Date(2026, 5, 15),
			allDay: true,
		}),
	);

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-range")).toBe(true);
	expect(block?.classList.contains("is-end-only")).toBe(false);
	expect(block?.classList.contains("is-undated")).toBe(false);
	expect(block?.classList.contains("undated")).toBe(false);

	const text = normalizedText(block);
	expect(text).toBe("12\u201315 Jun");
	expect(text.includes("\u2013")).toBe(true);
	expect(text.includes("-")).toBe(false);
	expect(text.match(/Jun/gi) ?? []).toHaveLength(1);
});

test("un periodo con hora en distintos días locales del mismo mes también muestra «12–15 Jun»", async () => {
	const { block } = await mountInContainer(
		makeEvent({
			startDate: new Date(2026, 5, 12, 19, 0),
			endDate: new Date(2026, 5, 15, 22, 0),
			allDay: false,
		}),
	);

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-range")).toBe(true);
	expect(normalizedText(block)).toBe("12\u201315 Jun");
});

test("un periodo que cruza de mes muestra ambos extremos con su propio mes y la clase is-range", async () => {
	const { block } = await mountInContainer(
		makeEvent({
			startDate: new Date(2026, 4, 28),
			endDate: new Date(2026, 5, 3),
			allDay: true,
		}),
	);

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-range")).toBe(true);
	expect(block?.classList.contains("is-end-only")).toBe(false);
	expect(block?.classList.contains("is-undated")).toBe(false);
	expect(block?.classList.contains("undated")).toBe(false);

	const text = normalizedText(block);
	expect(text).toMatch(/\b28\s+May\b.*\b3\s+Jun\b/);
});

test("un periodo que cruza de año muestra ambos extremos con su propio mes y la clase is-range", async () => {
	const { block } = await mountInContainer(
		makeEvent({
			startDate: new Date(2026, 11, 30),
			endDate: new Date(2027, 0, 2),
			allDay: true,
		}),
	);

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-range")).toBe(true);
	expect(block?.classList.contains("is-end-only")).toBe(false);
	expect(block?.classList.contains("is-undated")).toBe(false);
	expect(block?.classList.contains("undated")).toBe(false);

	const text = normalizedText(block);
	expect(text).toMatch(/\b30\s+Dec\b.*\b2\s+Jan\b/);
});

// ── Single day unchanged ─────────────────────────────────────────────────────

test("mismo día local o sólo fecha de inicio conservan el bloque de un solo día sin clases de variante", async () => {
	const cases = [
		{
			label: "all-day same day",
			startDate: new Date(2026, 5, 12),
			endDate: new Date(2026, 5, 12),
			allDay: true,
		},
		{
			label: "timed same day",
			startDate: new Date(2026, 5, 12, 19, 0),
			endDate: new Date(2026, 5, 12, 22, 30),
			allDay: false,
		},
		{
			label: "start only",
			startDate: new Date(2026, 5, 12),
			endDate: null,
			allDay: true,
		},
	];

	for (const item of cases) {
		const { container, block } = await mountInContainer(makeEvent(item));
		expect(block, item.label).not.toBeNull();
		expect(block?.getAttribute("aria-hidden"), item.label).toBe("true");
		expect(block?.classList.contains("is-range"), item.label).toBe(false);
		expect(block?.classList.contains("is-end-only"), item.label).toBe(false);
		expect(block?.classList.contains("is-undated"), item.label).toBe(false);
		expect(block?.classList.contains("undated"), item.label).toBe(false);
		expect(normalizedText(block), item.label).toBe("12 Jun");
		container.remove();
	}
});

// ── End date only (.is-end-only) ─────────────────────────────────────────────

test("sólo fecha de fin muestra la etiqueta visible «Until» encima del día y el mes con la clase is-end-only", async () => {
	const { block } = await mountInContainer(
		makeEvent({
			startDate: null,
			endDate: new Date(2026, 4, 30),
			allDay: true,
		}),
	);

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-end-only")).toBe(true);
	expect(block?.classList.contains("is-range")).toBe(false);
	expect(block?.classList.contains("is-undated")).toBe(false);
	expect(block?.classList.contains("undated")).toBe(false);

	expect(normalizedText(block)).toBe("Until 30 May");

	const untilRect = textRect(block, /Until/);
	const dayRect = textRect(block, /30/);
	const monthRect = textRect(block, /May/);
	expect(untilRect).not.toBeNull();
	expect(dayRect).not.toBeNull();
	expect(monthRect).not.toBeNull();
	expect(untilRect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
		(dayRect?.top ?? 0) + 2,
	);
	expect(dayRect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
		(monthRect?.top ?? 0) + 2,
	);
});

// ── Undated (.is-undated) ────────────────────────────────────────────────────

test("sin fecha usa la clase is-undated (no undated) en un bloque neutro con borde discontinuo", async () => {
	const single = await mountInContainer(
		makeEvent({ startDate: new Date(2026, 5, 12) }),
	);
	const singleBg = single.block
		? getComputedStyle(single.block).backgroundColor
		: "";
	single.container.remove();

	const { block } = await mountInContainer(makeEvent());

	expect(block).not.toBeNull();
	expect(block?.getAttribute("aria-hidden")).toBe("true");
	expect(block?.classList.contains("is-undated")).toBe(true);
	expect(block?.classList.contains("undated")).toBe(false);
	expect(block?.classList.contains("is-range")).toBe(false);
	expect(block?.classList.contains("is-end-only")).toBe(false);
	expect(normalizedText(block)).toBe("No date");

	const style = block ? getComputedStyle(block) : null;
	expect(style?.borderTopStyle).toBe("dashed");
	expect(Number.parseFloat(style?.borderTopWidth ?? "0")).toBeGreaterThan(0);
	expect(style?.backgroundColor).toBe(
		resolveColor("var(--wa-color-neutral-fill-quiet)"),
	);
	expect(style?.backgroundColor).not.toBe(singleBg);
});

// ── Narrow container (320 px): no clipping or overflow ──────────────────────

test("a 320 px de ancho, ninguna variante del bloque de fecha se recorta ni desborda", async () => {
	const variants: { label: string; stored: StoredEvent }[] = [
		{
			label: "same-month range",
			stored: makeEvent({
				startDate: new Date(2026, 5, 12),
				endDate: new Date(2026, 5, 15),
			}),
		},
		{
			label: "cross-month range",
			stored: makeEvent({
				startDate: new Date(2026, 4, 28),
				endDate: new Date(2026, 5, 3),
			}),
		},
		{
			label: "cross-year range",
			stored: makeEvent({
				startDate: new Date(2026, 11, 30),
				endDate: new Date(2027, 0, 2),
			}),
		},
		{
			label: "end-only",
			stored: makeEvent({
				startDate: null,
				endDate: new Date(2026, 4, 30),
			}),
		},
		{
			label: "undated",
			stored: makeEvent({
				startDate: null,
				endDate: null,
			}),
		},
	];

	for (const { label, stored } of variants) {
		const { container, card, block } = await mountInContainer(stored, 320);
		const title = card.shadowRoot?.querySelector<HTMLElement>("h3") ?? null;

		expect(block, label).not.toBeNull();
		expect(title, label).not.toBeNull();
		if (!block || !title) {
			container.remove();
			continue;
		}

		expect(block.scrollWidth, label).toBeLessThanOrEqual(block.clientWidth + 1);
		expect(block.scrollHeight, label).toBeLessThanOrEqual(
			block.clientHeight + 1,
		);
		expect(maxTextRightOverflow(block), label).toBeLessThanOrEqual(1);
		expect(block.getBoundingClientRect().right, label).toBeLessThanOrEqual(
			card.getBoundingClientRect().right + 1,
		);
		expect(title.getBoundingClientRect().left, label).toBeGreaterThanOrEqual(
			block.getBoundingClientRect().right - 1,
		);
		expect(card.scrollWidth, label).toBeLessThanOrEqual(card.clientWidth + 1);
		expect(container.scrollWidth, label).toBeLessThanOrEqual(
			container.clientWidth + 1,
		);

		container.remove();
	}
});

test("la tarjeta no compacta (Lo próximo) usa .display-date en lugar de .date-block", async () => {
	const { card, block } = await mountInContainer(
		makeEvent({ startDate: new Date(2026, 5, 12) }),
		340,
		false,
	);

	expect(block).toBeNull();
	expect(card.shadowRoot?.querySelector(".display-date")).not.toBeNull();
});
