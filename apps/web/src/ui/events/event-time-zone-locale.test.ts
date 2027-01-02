import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import { initLocale } from "../../i18n/localization.js";
import "./event-card.js";
import "./event-page.js";
import type { PlanuEventCard } from "./event-card.js";
import type { PlanuEventPage } from "./event-page.js";

const OriginalDateTimeFormat = Intl.DateTimeFormat;

function stubViewerTimeZone(viewerZone: string) {
	function DateTimeFormat(
		locales?: Intl.LocalesArgument,
		options?: Intl.DateTimeFormatOptions,
	) {
		const effectiveOptions =
			options?.timeZone === undefined
				? { ...options, timeZone: viewerZone }
				: options;
		return new OriginalDateTimeFormat(locales, effectiveOptions);
	}
	DateTimeFormat.prototype = OriginalDateTimeFormat.prototype;
	DateTimeFormat.supportedLocalesOf = OriginalDateTimeFormat.supportedLocalesOf;
	return vi
		.spyOn(Intl, "DateTimeFormat")
		.mockImplementation(
			DateTimeFormat as unknown as typeof Intl.DateTimeFormat,
		);
}

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: new Date("2026-07-04T17:30:00Z"),
	endDate: new Date("2026-07-04T19:00:00Z"),
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: false,
	isPublic: false,
	tags: [],
	createdAt: null,
	timeZone: "America/Los_Angeles",
	...overrides,
});

const UNTRANSLATED_ENGLISH =
	/\b(?:your time|in your time zone|other time zone|different time zone|another time zone|local time|plan time)\b/i;

beforeAll(async () => {
	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	const locale = await initLocale();
	if (locale !== "es") {
		throw new Error(`Expected Spanish locale, got "${locale}"`);
	}
});

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	vi.restoreAllMocks();
});

const metaText = (el: HTMLElement): string =>
	el.shadowRoot
		?.querySelector(".meta")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

test("en español, la ficha traduce los textos de zona horaria sin dejar etiquetas en inglés", async () => {
	const spy = stubViewerTimeZone("Asia/Tokyo");
	const page = document.createElement("planu-event-page") as PlanuEventPage;
	page.event = makeEvent();
	(page as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(page);
	await page.updateComplete;
	const text = metaText(page);
	spy.mockRestore();

	expect(text).toMatch(/\b10:30\b/);
	expect(text).toMatch(/\b0?2:30\b/);
	expect(text).not.toMatch(UNTRANSLATED_ENGLISH);
});

test("en español, la tarjeta traduce el aviso de otra zona horaria sin dejar etiquetas en inglés", async () => {
	const sameSpy = stubViewerTimeZone("America/Los_Angeles");
	const sameCard = document.createElement("planu-event-card") as PlanuEventCard;
	sameCard.event = makeEvent();
	// HU-1456: the period with its hours is on the compact cards.
	sameCard.compact = true;
	(sameCard as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(sameCard);
	await sameCard.updateComplete;
	const sameText = metaText(sameCard);
	sameSpy.mockRestore();
	document.body.replaceChildren();

	const otherSpy = stubViewerTimeZone("Asia/Tokyo");
	const otherCard = document.createElement(
		"planu-event-card",
	) as PlanuEventCard;
	otherCard.event = makeEvent();
	otherCard.compact = true;
	(otherCard as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(otherCard);
	await otherCard.updateComplete;
	const otherText = metaText(otherCard);
	otherSpy.mockRestore();

	expect(otherText).toMatch(/\b10:30\b/);
	expect(otherText.length).toBeGreaterThan(sameText.length);
	expect(otherText).not.toMatch(UNTRANSLATED_ENGLISH);
});
