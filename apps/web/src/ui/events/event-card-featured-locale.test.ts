import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	expect,
	test,
	vi,
} from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-1456: in Spanish, "Next up" translates the relative line ("Hoy", "Mañana",
// "En N días"), renders the long Spanish weekday ("miércoles") and month without
// horizontal overflow or awkward wrapping at 320 px, and has no featured badge.

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const NOW = new Date(2026, 4, 14, 10, 0); // Thursday, May 14, 2026

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto acústico al atardecer",
	description: "Entrada libre hasta completar aforo.",
	location: "Azotea del centro cultural",
	startDate: new Date(2026, 4, 20, 20, 30), // Wednesday, May 20, 2026
	endDate: new Date(2026, 4, 20, 22, 30),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: ["música"],
	createdAt: null,
	...overrides,
});

const nextFrame = (): Promise<void> =>
	new Promise((resolve) => requestAnimationFrame(() => resolve()));

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function lineCountOf(el: HTMLElement | null): number {
	if (!el) return 0;
	const range = document.createRange();
	range.selectNodeContents(el);
	const tops = new Set<number>();
	for (const rect of range.getClientRects()) {
		if (rect.width === 0 || rect.height === 0) continue;
		tops.add(Math.round(rect.top));
	}
	return tops.size;
}

async function mountInWidth(
	stored: StoredEvent,
	widthPx = 320,
): Promise<{ container: HTMLDivElement; card: PlanuEventCard }> {
	const container = document.createElement("div");
	container.style.boxSizing = "border-box";
	container.style.inlineSize = `${widthPx}px`;
	container.style.padding = "0";
	document.body.append(container);

	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.compact = false;
	card.event = stored;
	(card as unknown as { user: unknown }).user = { uid: "u1" };
	container.append(card);
	await card.updateComplete;
	await nextFrame();
	await nextFrame();
	return { container, card };
}

beforeAll(async () => {
	await document.fonts.ready;
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	vi.useRealTimers();
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español traduce la línea relativa (Hoy, Mañana, En N días) y no muestra insignia «Lo próximo»", async () => {
	const today = await mountInWidth(
		makeEvent({
			id: "es-today",
			startDate: new Date(2026, 4, 14, 20, 30),
			endDate: new Date(2026, 4, 14, 22, 0),
			allDay: false,
		}),
	);
	expect(
		normalizedText(today.card.shadowRoot?.querySelector(".relative")),
	).toMatch(/^Hoy\s*·\s*20:30$/);
	expect(today.card.shadowRoot?.querySelector(".featured-mark")).toBeNull();
	expect(today.card.shadowRoot?.textContent ?? "").not.toContain("Today");

	const tomorrow = await mountInWidth(
		makeEvent({
			id: "es-tomorrow",
			startDate: new Date(2026, 4, 15),
			endDate: new Date(2026, 4, 15),
			allDay: true,
		}),
	);
	expect(
		normalizedText(tomorrow.card.shadowRoot?.querySelector(".relative")),
	).toBe("Mañana");

	const inDays = await mountInWidth(
		makeEvent({
			id: "es-days",
			startDate: new Date(2026, 4, 19),
			endDate: new Date(2026, 4, 19),
			allDay: true,
		}),
	);
	const inDaysText = normalizedText(
		inDays.card.shadowRoot?.querySelector(".relative"),
	);
	expect(inDaysText).toMatch(/^(En|Dentro de) 5 días$/);
	expect(inDaysText).not.toMatch(/In 5 days/i);

	const inProgress = await mountInWidth(
		makeEvent({
			id: "es-in-progress",
			startDate: new Date(2026, 4, 12, 10, 0),
			endDate: new Date(2026, 4, 16, 20, 0),
			allDay: false,
		}),
	);
	expect(
		normalizedText(inProgress.card.shadowRoot?.querySelector(".relative")),
	).toBe("Hoy");
});

test("a 320 px con «miércoles» no hay scroll horizontal ni se parten mal el día de la semana ni el número", async () => {
	const { container, card } = await mountInWidth(
		makeEvent({
			id: "es-wed",
			startDate: new Date(2026, 4, 20, 20, 30), // miércoles 20 de mayo de 2026
			endDate: new Date(2026, 4, 20, 22, 30),
		}),
		320,
	);

	const weekday = card.shadowRoot?.querySelector<HTMLElement>(
		".display-date .weekday",
	);
	const dayNumber = card.shadowRoot?.querySelector<HTMLElement>(
		".display-date .day-number",
	);
	const where = card.shadowRoot?.querySelector<HTMLElement>(".where");

	expect(normalizedText(weekday).toLowerCase()).toBe("miércoles");
	expect(normalizedText(dayNumber)).toBe("20");
	expect(normalizedText(where).toLowerCase()).toContain("mayo");
	expect(normalizedText(where)).not.toContain("2026");

	expect(weekday ? getComputedStyle(weekday).whiteSpace : "").toBe("nowrap");
	expect(dayNumber ? getComputedStyle(dayNumber).whiteSpace : "").toBe(
		"nowrap",
	);
	expect(lineCountOf(weekday ?? null)).toBe(1);
	expect(lineCountOf(dayNumber ?? null)).toBe(1);

	expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
	expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);
});
