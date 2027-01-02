import { afterEach, expect, test, vi } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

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

async function mount(
	stored: StoredEvent,
	compact = true,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const metaText = (el: PlanuEventCard): string =>
	el.shadowRoot
		?.querySelector(".meta")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

const dateBlockText = (el: PlanuEventCard): string =>
	el.shadowRoot
		?.querySelector(".date-block")
		?.textContent?.replace(/\s+/g, " ")
		.trim() ?? "";

test("la lista muestra la hora del plan e indica que es de otra zona", async () => {
	// 2026-07-04T17:30:00Z – 19:00:00Z:
	// - America/Los_Angeles (UTC-7): Jul 4, 10:30 AM – 12:00 PM
	// - Asia/Tokyo (UTC+9):          Jul 5, 2:30 AM – 4:00 AM
	// - America/Santiago (UTC-4):    Jul 4, 1:30 PM – 3:00 PM (runner TZ)
	const plan = makeEvent({
		startDate: new Date("2026-07-04T17:30:00Z"),
		endDate: new Date("2026-07-04T19:00:00Z"),
		allDay: false,
		timeZone: "America/Los_Angeles",
	});

	stubViewerTimeZone("America/Los_Angeles");
	const sameZoneMeta = metaText(await mount(plan));
	vi.restoreAllMocks();
	document.body.replaceChildren();

	stubViewerTimeZone("Asia/Tokyo");
	const otherZoneCard = await mount(plan);
	const otherZoneMeta = metaText(otherZoneCard);

	// Shows the plan's time, not the viewer's or runner's time.
	expect(otherZoneMeta).toMatch(/\b10:30\b/);
	expect(otherZoneMeta).toMatch(/\b12:00\b/);
	expect(otherZoneMeta).not.toMatch(/\b0?2:30\b/);
	expect(otherZoneMeta).not.toMatch(/\b(?:1:30|13:30)\b/);
	// Indicates it is from another time zone (extra visible text beyond the plain date).
	expect(otherZoneMeta.length).toBeGreaterThan(sameZoneMeta.length);
	expect(otherZoneMeta.replace(sameZoneMeta, "").trim().length).toBeGreaterThan(
		0,
	);
});

test("un plan de día completo muestra los mismos días en la lista en cualquier zona", async () => {
	// Midnight Jul 4 – Jul 6 in Europe/Madrid (UTC+2) is Jul 3 – Jul 5 in America/Los_Angeles.
	const madridAllDay = makeEvent({
		startDate: new Date("2026-07-03T22:00:00Z"),
		endDate: new Date("2026-07-05T22:00:00Z"),
		allDay: true,
		timeZone: "Europe/Madrid",
	});

	stubViewerTimeZone("Europe/Madrid");
	const madridCard = await mount(madridAllDay);
	const madridMeta = metaText(madridCard);
	const madridBlock = dateBlockText(madridCard);
	vi.restoreAllMocks();
	document.body.replaceChildren();

	stubViewerTimeZone("America/Los_Angeles");
	const laCard = await mount(madridAllDay);
	const laMeta = metaText(laCard);
	const laBlock = dateBlockText(laCard);
	vi.restoreAllMocks();
	document.body.replaceChildren();

	stubViewerTimeZone("Asia/Tokyo");
	const tokyoCard = await mount(madridAllDay);
	const tokyoMeta = metaText(tokyoCard);
	const tokyoBlock = dateBlockText(tokyoCard);

	expect(laMeta).toBe(madridMeta);
	expect(tokyoMeta).toBe(madridMeta);
	expect(laBlock).toBe(madridBlock);
	expect(tokyoBlock).toBe(madridBlock);
	expect(laMeta).toMatch(/\b4\b/);
	expect(laMeta).toMatch(/\b6\b/);
	expect(laMeta).not.toMatch(/\b3\b/);
	expect(laBlock).toMatch(/4.*6/);
});

test("con la misma hora en ambas zonas o sin timeZone, la lista se ve como hoy", async () => {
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
});

test("un timeZone inválido se trata como sin zona y no rompe el render de la tarjeta", async () => {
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

test("en Lo próximo (no compacto), muestra la hora en la zona del plan en .relative y mantiene el aviso de otra zona", async () => {
	const plan = makeEvent({
		startDate: new Date("2026-07-04T17:30:00Z"),
		endDate: new Date("2026-07-04T19:00:00Z"),
		allDay: false,
		timeZone: "America/Los_Angeles",
	});

	stubViewerTimeZone("Asia/Tokyo");
	const card = await mount(plan, false);
	const relativeText =
		card.shadowRoot
			?.querySelector(".relative")
			?.textContent?.replace(/\s+/g, " ")
			.trim() ?? "";
	const fullText =
		card.shadowRoot?.textContent?.replace(/\s+/g, " ").trim() ?? "";

	expect(relativeText).toMatch(/\b10:30\b/);
	expect(relativeText).not.toMatch(/\b0?2:30\b/);
	expect(fullText).toContain("Time in another time zone");
});
