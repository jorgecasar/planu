import { afterEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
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
	title: "Summer concert",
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

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

async function mount(stored: StoredEvent): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page") as PlanuEventPage;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const metaText = (el: PlanuEventPage): string =>
	el.shadowRoot
		?.querySelector(".meta")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

test("con zonas que dan horas distintas, la ficha muestra la hora del plan con el nombre de su zona y la hora propia", async () => {
	// 2026-07-04T17:30:00Z – 19:00:00Z:
	// - America/Los_Angeles (UTC-7): Jul 4, 10:30 AM – 12:00 PM
	// - Asia/Tokyo (UTC+9):          Jul 5, 2:30 AM – 4:00 AM
	// - America/Santiago (UTC-4):    Jul 4, 1:30 PM – 3:00 PM (runner TZ)
	stubViewerTimeZone("Asia/Tokyo");

	const el = await mount(
		makeEvent({
			startDate: new Date("2026-07-04T17:30:00Z"),
			endDate: new Date("2026-07-04T19:00:00Z"),
			allDay: false,
			timeZone: "America/Los_Angeles",
		}),
	);

	const text = metaText(el);
	// Plan's wall-clock time in America/Los_Angeles.
	expect(text).toMatch(/\b10:30\b/);
	expect(text).toMatch(/\b12:00\b/);
	// Name of the plan's time zone.
	expect(text).toMatch(
		/America\/Los_Angeles|Los Angeles|Pacific|PDT|PST|\bPT\b|GMT-7|UTC-7/i,
	);
	// Viewer's own wall-clock time in Asia/Tokyo (next day).
	expect(text).toMatch(/\b0?2:30\b/);
	expect(text).toMatch(/\b0?4:00\b/);
	expect(text).toMatch(/\b5\b/);
	// Never falls back to the runner's time zone.
	expect(text).not.toMatch(/\b(?:1:30|13:30)\b/);
});

test("un plan de día completo muestra los mismos días en cualquier zona", async () => {
	// Midnight Jul 4 – Jul 6 in Europe/Madrid (UTC+2) is Jul 3 – Jul 5 in America/Los_Angeles.
	const madridAllDay = makeEvent({
		startDate: new Date("2026-07-03T22:00:00Z"),
		endDate: new Date("2026-07-05T22:00:00Z"),
		allDay: true,
		timeZone: "Europe/Madrid",
	});

	stubViewerTimeZone("Europe/Madrid");
	const inMadrid = metaText(await mount(madridAllDay));
	vi.restoreAllMocks();
	document.body.replaceChildren();

	stubViewerTimeZone("America/Los_Angeles");
	const inLosAngeles = metaText(await mount(madridAllDay));
	vi.restoreAllMocks();
	document.body.replaceChildren();

	stubViewerTimeZone("Asia/Tokyo");
	const inTokyo = metaText(await mount(madridAllDay));
	vi.restoreAllMocks();
	document.body.replaceChildren();

	expect(inLosAngeles).toBe(inMadrid);
	expect(inTokyo).toBe(inMadrid);
	expect(inLosAngeles).toMatch(/\b4\b/);
	expect(inLosAngeles).toMatch(/\b6\b/);
	expect(inLosAngeles).not.toMatch(/\b3\b/);
	expect(inLosAngeles).not.toMatch(/\b5\b/);

	// Reverse direction: midnight Jul 4 in Pacific/Honolulu (UTC-10) is Jul 5 in Pacific/Kiritimati (UTC+14).
	const honoluluAllDay = makeEvent({
		startDate: new Date("2026-07-04T10:00:00Z"),
		endDate: new Date("2026-07-04T10:00:00Z"),
		allDay: true,
		timeZone: "Pacific/Honolulu",
	});

	stubViewerTimeZone("Pacific/Kiritimati");
	const inKiritimati = metaText(await mount(honoluluAllDay));

	expect(inKiritimati).toMatch(/\b4\b/);
	expect(inKiritimati).not.toMatch(/\b5\b/);
});

test("con la misma hora en ambas zonas o sin timeZone, la ficha se ve como hoy", async () => {
	// 2026-07-04T17:30:00Z – 21:00:00Z is Jul 4, 7:30 PM – 11:00 PM in both Madrid and Paris.
	stubViewerTimeZone("Europe/Madrid");
	const base = {
		startDate: new Date("2026-07-04T17:30:00Z"),
		endDate: new Date("2026-07-04T21:00:00Z"),
		allDay: false,
	};

	const withoutZone = metaText(await mount(makeEvent(base)));
	document.body.replaceChildren();

	const sameIana = metaText(
		await mount(makeEvent({ ...base, timeZone: "Europe/Madrid" })),
	);
	document.body.replaceChildren();

	const sameOffsetOtherIana = metaText(
		await mount(makeEvent({ ...base, timeZone: "Europe/Paris" })),
	);

	expect(withoutZone).toMatch(/\b(?:7:30\s*PM|19:30)\b/i);
	expect(withoutZone).toMatch(/\b(?:11:00\s*PM|23:00)\b/i);
	expect(sameIana).toBe(withoutZone);
	expect(sameOffsetOtherIana).toBe(withoutZone);
	expect(sameIana).not.toMatch(/Europe\/Madrid|Madrid|CEST|GMT\+2/i);
	expect(sameOffsetOtherIana).not.toMatch(/Europe\/Paris|Paris|CEST|GMT\+2/i);
});

test("un timeZone inválido se trata como sin zona y no rompe el render de la ficha", async () => {
	stubViewerTimeZone("America/Bogota");

	const timedBase = {
		startDate: new Date("2026-07-04T17:30:00Z"),
		endDate: new Date("2026-07-04T21:00:00Z"),
		allDay: false,
	};
	const timedWithoutZone = metaText(await mount(makeEvent(timedBase)));
	document.body.replaceChildren();

	const timedInvalid = metaText(
		await mount(makeEvent({ ...timedBase, timeZone: "Mars/Olympus_Mons" })),
	);
	document.body.replaceChildren();

	const allDayBase = {
		startDate: new Date("2026-07-04T12:00:00Z"),
		endDate: new Date("2026-07-04T12:00:00Z"),
		allDay: true,
	};
	const allDayWithoutZone = metaText(await mount(makeEvent(allDayBase)));
	document.body.replaceChildren();

	const allDayInvalid = metaText(
		await mount(makeEvent({ ...allDayBase, timeZone: "Mars/Olympus_Mons" })),
	);

	expect(timedInvalid).toBe(timedWithoutZone);
	expect(timedInvalid).not.toContain("Mars/Olympus_Mons");
	expect(allDayInvalid).toBe(allDayWithoutZone);
	expect(allDayInvalid).not.toContain("Mars/Olympus_Mons");
});
