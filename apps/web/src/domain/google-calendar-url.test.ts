import { expect, test } from "vitest";
import type { CalendarEvent } from "./build-ics.js";
import type { EventPlanInput } from "./event-plan.js";
import { googleCalendarUrl } from "./google-calendar-url.js";

const day = (year: number, month: number, date: number) =>
	new Date(year, month - 1, date);

/** Minute 37: it's not midnight in any time zone. See `build-ics.test.ts`. */
const at = (hourUtc: number) => new Date(Date.UTC(2026, 5, 12, hourUtc, 37, 0));

const event = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
	id: "abc123",
	title: "Feria del libro",
	startDate: day(2026, 6, 12),
	allDay: true,
	...extra,
});

const params = (url: string) => new URL(url).searchParams;

test("apunta a la plantilla de Google con el título del evento", () => {
	const url = googleCalendarUrl(event()) ?? "";

	expect(url.startsWith("https://calendar.google.com/calendar/render?")).toBe(
		true,
	);
	expect(params(url).get("action")).toBe("TEMPLATE");
	expect(params(url).get("text")).toBe("Feria del libro");
});

test("un día completo va con fechas sueltas y fin exclusivo", () => {
	const url =
		googleCalendarUrl(
			event({ startDate: day(2026, 6, 12), endDate: day(2026, 6, 14) }),
		) ?? "";

	expect(params(url).get("dates")).toBe("20260612/20260615");
});

test("un evento con hora va en UTC", () => {
	const url =
		googleCalendarUrl(
			event({ startDate: at(9), endDate: at(11), allDay: false }),
		) ?? "";

	expect(params(url).get("dates")).toBe("20260612T093700Z/20260612T113700Z");
});

test("sin fin declarado se repite el inicio, que es lo que exige el parámetro", () => {
	const url =
		googleCalendarUrl(event({ startDate: at(9), allDay: false })) ?? "";

	expect(params(url).get("dates")).toBe("20260612T093700Z/20260612T093700Z");
});

test("arrastra descripción y ubicación cuando existen", () => {
	const url =
		googleCalendarUrl(
			event({ description: "Trae tu libro", location: "Retiro" }),
		) ?? "";

	expect(params(url).get("details")).toBe("Trae tu libro");
	expect(params(url).get("location")).toBe("Retiro");
});

test("omite los parámetros vacíos en vez de mandarlos en blanco", () => {
	const url = googleCalendarUrl(event()) ?? "";

	expect(params(url).has("details")).toBe(false);
	expect(params(url).has("location")).toBe(false);
});

test("escapa lo que rompería la propia URL", () => {
	// An unescaped `&` would turn the rest of the title into another parameter.
	const url = googleCalendarUrl(event({ title: "Pan & vino, café" })) ?? "";

	expect(params(url).get("text")).toBe("Pan & vino, café");
	expect(url).not.toContain("& vino");
});

test("un evento sin fechas no tiene enlace: se avisa en su lugar", () => {
	expect(googleCalendarUrl(event({ startDate: null, endDate: null }))).toBe(
		null,
	);
});

test("el enlace de más información va en los detalles (GH-770)", () => {
	const withDescription =
		googleCalendarUrl(
			event({ description: "Trae tu libro", infoUrl: "https://example.com" }),
		) ?? "";
	expect(params(withDescription).get("details")).toBe(
		"Trae tu libro\n\nhttps://example.com",
	);

	const alone =
		googleCalendarUrl(event({ infoUrl: "https://example.com" })) ?? "";
	expect(params(alone).get("details")).toBe("https://example.com");
});

// ── The concrete plan of a window event (HU-1067) ─────────────────────────────

/** A window event: an all-day period, any day of which is good to go. */
const windowEvent = (extra: Partial<CalendarEvent & EventPlanInput> = {}) => ({
	...event({ startDate: day(2026, 6, 1), endDate: day(2026, 6, 30) }),
	kind: "window" as const,
	...extra,
});

const dates = (subject: CalendarEvent) =>
	params(googleCalendarUrl(subject) ?? "").get("dates");

test("un evento window con plan enlaza plannedAt con su duración", () => {
	expect(dates(windowEvent({ plannedAt: at(9), plannedDurationMin: 45 }))).toBe(
		"20260612T093700Z/20260612T102200Z",
	);
});

test("un plan sin duración ni kind dura 120 minutos en el enlace", () => {
	expect(dates(windowEvent({ kind: undefined, plannedAt: at(9) }))).toBe(
		"20260612T093700Z/20260612T113700Z",
	);
});

test("el enlace sólo cambia para un window con plan", () => {
	expect([
		dates(windowEvent({ plannedAt: at(9) })),
		dates(windowEvent({ plannedAt: null, plannedDurationMin: 45 })),
		dates(windowEvent({ kind: "multiDay", plannedAt: at(9) })),
	]).toEqual([
		"20260612T093700Z/20260612T113700Z",
		"20260601/20260701",
		"20260601/20260701",
	]);
});

// ── Plan time zone (HU-1327) ──────────────────────────────────────────────────

const withTimeZone = (value: CalendarEvent, timeZone: string): CalendarEvent =>
	({ ...value, timeZone }) as CalendarEvent;

test("un día completo de otra zona conserva sus días de calendario en Google Calendar", () => {
	// 2026-06-12 00:00 and 2026-06-14 00:00 in Asia/Tokyo (UTC+9).
	// In America/Santiago and UTC both instants fall on the previous day.
	const url =
		googleCalendarUrl(
			withTimeZone(
				event({
					startDate: new Date(Date.UTC(2026, 5, 11, 15, 0, 0)),
					endDate: new Date(Date.UTC(2026, 5, 13, 15, 0, 0)),
					allDay: true,
				}),
				"Asia/Tokyo",
			),
		) ?? "";

	expect(params(url).get("dates")).toBe("20260612/20260615");
});

test("un plan con hora y zona marca el mismo instante UTC en Google Calendar", () => {
	const url =
		googleCalendarUrl(
			withTimeZone(
				event({
					startDate: new Date(Date.UTC(2026, 5, 11, 15, 30, 0)),
					endDate: new Date(Date.UTC(2026, 5, 11, 17, 30, 0)),
					allDay: false,
				}),
				"Asia/Tokyo",
			),
		) ?? "";

	expect(params(url).get("dates")).toBe("20260611T153000Z/20260611T173000Z");
});

test("una zona inválida en un día completo no rompe el enlace de Google Calendar", () => {
	let url: string | null = null;
	let error: unknown;
	try {
		url = googleCalendarUrl(
			withTimeZone(
				event({ startDate: day(2026, 6, 12), allDay: true }),
				"Not/A_Zone",
			),
		);
	} catch (caught) {
		error = caught;
	}

	expect(error).toBeUndefined();
	expect(params(url ?? "").get("dates")).toBe("20260612/20260613");
});
