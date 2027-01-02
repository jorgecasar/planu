import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";

import { afterAll, afterEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

// HU-971: translated date block labels in Spanish ("Hasta", "Sin fecha",
// and localized short months in ranges).

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Exposición de papel y luz",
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

async function mountDateBlock(
	stored: StoredEvent,
): Promise<{ card: PlanuEventCard; block: HTMLElement | null }> {
	const card = document.createElement("planu-event-card") as PlanuEventCard;
	card.event = stored;
	// HU-1456: only the compact cards have a date block.
	card.compact = true;
	(card as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(card);
	await card.updateComplete;
	const block =
		card.shadowRoot?.querySelector<HTMLElement>(".date-block") ?? null;
	return { card, block };
}

function normalizedText(node: Element | null | undefined): string {
	return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español, el bloque de fecha traduce «Hasta», «Sin fecha» y los meses en los rangos", async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	expect(locale).toBe("es");

	const endOnly = await mountDateBlock(
		makeEvent({ startDate: null, endDate: new Date(2026, 4, 30) }),
	);
	expect(endOnly.block).not.toBeNull();
	expect(endOnly.block?.getAttribute("aria-hidden")).toBe("true");
	expect(endOnly.block?.classList.contains("is-end-only")).toBe(true);
	expect(normalizedText(endOnly.block)).toMatch(/^Hasta 30 may\.?$/);
	expect(normalizedText(endOnly.block)).not.toMatch(/\bUntil\b/i);
	endOnly.card.remove();

	const undated = await mountDateBlock(makeEvent());
	expect(undated.block).not.toBeNull();
	expect(undated.block?.getAttribute("aria-hidden")).toBe("true");
	expect(undated.block?.classList.contains("is-undated")).toBe(true);
	expect(undated.block?.classList.contains("undated")).toBe(false);
	expect(normalizedText(undated.block)).toBe("Sin fecha");
	expect(normalizedText(undated.block)).not.toMatch(/\bNo date\b/i);
	undated.card.remove();

	const sameMonth = await mountDateBlock(
		makeEvent({
			startDate: new Date(2026, 5, 12),
			endDate: new Date(2026, 5, 15),
		}),
	);
	expect(sameMonth.block).not.toBeNull();
	expect(sameMonth.block?.classList.contains("is-range")).toBe(true);
	expect(normalizedText(sameMonth.block)).toMatch(/^12\u201315 jun\.?$/);
	sameMonth.card.remove();

	const crossMonth = await mountDateBlock(
		makeEvent({
			startDate: new Date(2026, 4, 28),
			endDate: new Date(2026, 5, 3),
		}),
	);
	expect(crossMonth.block).not.toBeNull();
	expect(crossMonth.block?.classList.contains("is-range")).toBe(true);
	expect(normalizedText(crossMonth.block)).toMatch(
		/\b28\s+may\.?\b.*\b3\s+jun\.?\b/,
	);
	crossMonth.card.remove();
});
