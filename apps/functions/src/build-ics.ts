/**
 * COPY of what the feed needs from `apps/web/src/domain/build-ics.ts` and
 * `event-plan.ts` (ADR 0052): functions cannot import apps/web. The rationale
 * lives there; change both together. `calendar-feed.test.ts` guards the copy.
 */

export interface CalendarEvent {
	id: string;
	title: string;
	description?: string | undefined;
	location?: string | undefined;
	infoUrl?: string | undefined;
	startDate?: Date | null | undefined;
	endDate?: Date | null | undefined;
	allDay?: boolean | undefined;
	kind?: "multiDay" | "window" | undefined;
	plannedAt?: Date | null | undefined;
	plannedDurationMin?: number | undefined;
}

interface CalendarWindow {
	start: Date;
	/** Exclusive when all-day; null when there is a time and no end. */
	end: Date | null;
	allDay: boolean;
}

export const ICS_MIME_TYPE = "text/calendar;charset=utf-8";

const CRLF = "\r\n";
const ENCODER = new TextEncoder();

/** C0 but the tab, DEL, C1 and the Unicode line and paragraph separators. */
function isControl(code: number): boolean {
	if (code === 0x09) return false;
	if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
	return code === 0x2028 || code === 0x2029;
}

function stripControls(value: string): string {
	let clean = "";
	for (const char of value) {
		if (!isControl(char.codePointAt(0) ?? 0)) clean += char;
	}
	return clean;
}

export function escapeText(value: string): string {
	return stripControls(
		value
			.replace(/\\/g, "\\\\")
			.replace(/;/g, "\\;")
			.replace(/,/g, "\\,")
			.replace(/\r\n|\r|\n/g, "\\n"),
	);
}

// Stricter than the web builder: the feed reaches other calendar apps.
const WEB_URL = /^https?:\/\/[^\s\p{Cc}]+$/iu;

/** Folds at 75 octets, counting the space that opens a continuation. */
function foldLine(line: string): string {
	const segments: string[] = [];
	let current = "";
	let bytes = 0;
	let limit = 75;
	for (const char of line) {
		const size = ENCODER.encode(char).length;
		if (bytes + size > limit) {
			segments.push(current);
			current = "";
			bytes = 0;
			limit = 74;
		}
		current += char;
		bytes += size;
	}
	segments.push(current);
	return segments.join(`${CRLF} `);
}

const pad = (value: number, length = 2): string =>
	String(value).padStart(length, "0");

const toIcsDate = (date: Date): string =>
	`${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;

const toIcsDateTime = (date: Date): string =>
	`${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
	`T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;

function nextDay(date: Date): Date {
	const next = new Date(date);
	next.setDate(next.getDate() + 1);
	return next;
}

/** The chosen day of a `window` event, two hours long by default. */
function planWindow(event: CalendarEvent): CalendarWindow | null {
	const { kind = "window", plannedAt, plannedDurationMin = 120 } = event;
	if (kind !== "window" || !plannedAt) return null;
	const end = new Date(plannedAt.getTime() + plannedDurationMin * 60_000);
	return { start: plannedAt, end, allDay: false };
}

function calendarWindow(event: CalendarEvent): CalendarWindow | null {
	const plan = planWindow(event);
	if (plan) return plan;
	const start = event.startDate ?? event.endDate ?? null;
	if (!start) return null;
	const declaredEnd = event.startDate ? (event.endDate ?? null) : null;
	const allDay = event.allDay ?? true;
	if (allDay) return { start, end: nextDay(declaredEnd ?? start), allDay };
	return {
		start,
		end: declaredEnd && declaredEnd > start ? declaredEnd : null,
		allDay,
	};
}

function dateLine(name: string, value: Date, allDay: boolean): string {
	return allDay
		? `${name};VALUE=DATE:${toIcsDate(value)}`
		: `${name}:${toIcsDateTime(value)}`;
}

function textLines(event: CalendarEvent): string[] {
	const url =
		event.infoUrl && WEB_URL.test(event.infoUrl) ? event.infoUrl : undefined;
	const description = [event.description, url].filter(Boolean).join("\n\n");
	return [
		`SUMMARY:${escapeText(event.title)}`,
		...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
		...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
		...(url ? [`URL:${url}`] : []),
	];
}

/** Only an event with a chosen start time reminds. */
function alarmLines(event: CalendarEvent): string[] {
	if (!event.startDate || event.allDay !== false) return [];
	return [
		"BEGIN:VALARM",
		"ACTION:DISPLAY",
		`DESCRIPTION:${escapeText(event.title)}`,
		"TRIGGER:-PT1H",
		"END:VALARM",
	];
}

function veventLines(event: CalendarEvent, now: Date): string[] {
	const window = calendarWindow(event);
	if (!window) return [];
	const { start, end, allDay } = window;
	if (!event.id) {
		throw new TypeError("An event without an id cannot be exported");
	}
	return [
		"BEGIN:VEVENT",
		`UID:${escapeText(`${event.id}@planu.app`)}`,
		`DTSTAMP:${toIcsDateTime(now)}`,
		dateLine("DTSTART", start, allDay),
		...(end ? [dateLine("DTEND", end, allDay)] : []),
		...textLines(event),
		...alarmLines(event),
		"END:VEVENT",
	];
}

/** Events with no date and no chosen day are left out. */
export function buildIcs(
	events: readonly CalendarEvent[],
	{ now }: { now: Date },
): string {
	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//planu//planu calendar export//EN",
		"CALSCALE:GREGORIAN",
		...events.flatMap((event) => veventLines(event, now)),
		"END:VCALENDAR",
	];
	return `${lines.map(foldLine).join(CRLF)}${CRLF}`;
}
