import "@awesome.me/webawesome/dist/styles/webawesome.css";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./month-menu.js";

type Menu = HTMLElement & {
	events: readonly StoredEvent[];
	today?: Date;
	updateComplete: Promise<unknown>;
};

function local(text: string): Date {
	return new Date(text.includes("T") ? text : `${text}T12:00`);
}

function datedPlan(id: string, title: string, start: string): StoredEvent {
	return {
		id,
		title,
		description: "",
		startDate: local(start),
		endDate: null,
		location: "",
		imageUrl: "",
		userId: "u1",
		memberIds: ["u1"],
		roles: {},
		allDay: false,
		isPublic: false,
		tags: [],
		createdAt: null,
	} as StoredEvent;
}

function undatedIdea(id: string, title: string): StoredEvent {
	return {
		id,
		title,
		description: "",
		startDate: null,
		endDate: null,
		location: "",
		imageUrl: "",
		userId: "u1",
		memberIds: ["u1"],
		roles: {},
		allDay: true,
		isPublic: false,
		tags: [],
		createdAt: null,
	} as StoredEvent;
}

const VIEWPORT = { width: window.innerWidth, height: window.innerHeight };

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(async () => {
	document.body.innerHTML = "";
	await page.viewport(VIEWPORT.width, VIEWPORT.height);
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("en español, el bloque de ideas sin fecha y el anuncio del lector de pantalla están traducidos y usan «plan»", async () => {
	await page.viewport(390, 744);
	const el = document.createElement("planu-month-menu") as unknown as Menu;
	el.today = local("2026-12-15");
	el.events = [
		datedPlan("p1", "Cena", "2026-12-15T20:00"),
		undatedIdea("i1", "Idea ramen"),
		undatedIdea("i2", "Idea museo"),
	];
	document.body.append(el);
	await el.updateComplete;

	el.shadowRoot?.querySelector<HTMLButtonElement>(".toggle")?.click();
	await el.updateComplete;

	const headings = [
		...(el.shadowRoot?.querySelectorAll<HTMLElement>(
			".day-plans h2, .day-plans h3, .day-plans h4",
		) ?? []),
	];
	const ideasHeading = headings.find(
		(heading) =>
			!heading.classList.contains("day-heading") &&
			/ideas/i.test(heading.textContent ?? ""),
	);
	expect(ideasHeading?.textContent?.trim()).toBe("Ideas sin fecha");

	const dayPlansText = (
		el.shadowRoot?.querySelector(".day-plans")?.textContent ?? ""
	).replace(/\s+/g, " ");
	expect(dayPlansText).toContain("1 plan");
	expect(dayPlansText).not.toMatch(/evento/i);
	expect(dayPlansText).not.toContain("Ideas with no date");

	const cal = el.shadowRoot?.querySelector("planu-month-calendar");
	cal?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-15") }),
	);
	await el.updateComplete;

	const live = el.shadowRoot?.querySelector('[aria-live], [role="status"]');
	const announcementToday = (live?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();
	expect(announcementToday).toContain("1 plan");
	expect(announcementToday).toMatch(/\b2\s+ideas\b/i);
	expect(announcementToday).not.toMatch(/evento/i);

	// Empty future day in Spanish
	cal?.dispatchEvent(
		new CustomEvent("planu-day-selected", { detail: local("2026-12-16") }),
	);
	await el.updateComplete;

	const emptyDayText = (
		el.shadowRoot?.querySelector(".day-plans")?.textContent ?? ""
	).replace(/\s+/g, " ");
	expect(emptyDayText).toContain("0 planes");
	expect(emptyDayText).toContain("No hay planes este día.");
	expect(emptyDayText).not.toMatch(/evento/i);

	const announcementEmpty = (live?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();
	expect(announcementEmpty).toContain("0 planes");
	expect(announcementEmpty).toMatch(/\b2\s+ideas\b/i);
	expect(announcementEmpty).not.toMatch(/evento/i);
});
