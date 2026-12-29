/**
 * What a model answers about an event: the rules it is given for dates and
 * tags, and the defensive parsing of its reply. Pure, so every extraction path
 * (image, text, links) shares it.
 */

import { completeEnd, defaultEnd } from "./event-period.js";
import { type EventKind, isMultiDaySpan } from "./event-plan.js";
import { toInputDate } from "./format-dates.js";
import { isHttpUrl, MAX_URL_LENGTH } from "./linkify.js";
import { stripCodeFence } from "./strip-code-fence.js";
import { normalizeTags } from "./tags.js";

/** At most this many tags come back with the event, so it stays one request. */
export const MAX_GENERATED_TAGS = 3;

export interface GeneratedEvent {
	title: string;
	description: string;
	location: string;
	startDate: Date | null;
	endDate: Date | null;
	/** Up to three short tags the model proposed with the event. */
	tags: string[];
	/**
	 * Whether either date carries an hour. Without this, the extraction lost
	 * the hour the instant it had gotten it: the editor only shows the time
	 * fields when `allDay` is `false` (decision 4 of the hours spec), and
	 * `draft.allDay` always arrived `undefined` — all-day by default.
	 */
	allDay: boolean;
	/**
	 * The «More information» link the source carries (GH-785). Absent, not
	 * empty, when there is none or it is not http(s).
	 */
	infoUrl?: string;
	/** The proposed kind (ADR 0032), only on events that span several days. */
	kind?: EventKind;
}

/**
 * The date rules, which are the same for the image and for the text.
 *
 * Three things the model does not resolve on its own, and each used to cost
 * a badly filled field:
 *
 * 1. **It does not know what day it is.** Asking it to "assume the current
 *    year" was asking it for data it does not have; faced with "20 June" it
 *    either made one up or left the year out.
 * 2. **It writes the date in the language of the text** unless told
 *    otherwise, and no `Date` understands "20 de junio".
 * 3. **Start and end are not always the same case.** A dinner happens on one
 *    day — start and end the same —; a course that "starts on 1 September"
 *    has no end; and "before 30 June" is a deadline, which is an **end** and
 *    not a start. Filling them in with a fixed rule gets two out of three
 *    wrong.
 */
export function dateRules(today: Date, timeZone = userTimeZone()): string {
	return `- Today is ${toInputDate(today)}. The user's time zone is ${timeZone}.
- Write times as the local clock time in that zone: never add "Z", "UTC" or an offset such as "+01:00". Resolve "next Friday", "in June" or any date without a year against it.
- If the year is missing, use the current one; if that date has already passed, use the next year, except for a period that is still ongoing.
- A period without a year whose end has not passed is ongoing: keep the start, even when it is a past date, and do not carry it to the next year. When the period crosses New Year ("20 NOV - 06 ENE") and today is in January, the start belongs to the past year.
- Write dates in ISO 8601 and nothing else: YYYY-MM-DD, or YYYY-MM-DDTHH:mm when there is a time. Never in words, never in any other format.
- Something that happens on a single day — a dinner, a meeting, a concert — starts and ends that day: the end is on the same day as the start.
- A single date without a time is a one-day event: endDate equal to startDate. Copy the same value.
- The one-hour rule applies only to a single date with a time and no end: such a date lasts one hour, so endDate is startDate plus one hour, never the same instant.
- When the source gives several dates or sessions ("del 12 al 14 de marzo", "12, 13 y 14 de marzo") or date ranges for one event (a programme with several days), the earliest start is the first session's start and the latest end is the last day's closing, each with its own time when it has one. Do not stop at the first date you find.
- With several shifts (morning and afternoon, or different hours on different days), the start is the first opening of the first day and the end is the closing of the last shift of the last day. Each day keeps its own opening and closing: do not apply one day's hours to another.
- Two dates side by side on a poster are the start and the end of one period even with no dash, "al" or other separator between them (two boxes reading "20 NOV" and "06 ENE"): never keep only the first.
- Leave the end empty ONLY when the source clearly says the event is open-ended, such as "starting", "from ... onwards", "empieza el" or "a partir del". A date or a time alone never means open-ended.
- A deadline — "before June 30", "until Friday", "by the 15th" — is an end, not a start: fill the end and leave the start empty.
- A range written without a year can cross New Year ("20 NOV - 06 ENE", "del 20 de noviembre al 6 de enero"). When the end is earlier in the calendar than the start, the end belongs to the year after the start's: the end year is always the start year plus one, never the same year.
- Never write a date the source does not give. Copying the start into the end is allowed: it is not inventing a date.
- If structured data brings startDate and endDate on different days, the end is never on the same day as the start.
- The description keeps each schedule with its days, and the closed days; they are not folded into startDate or endDate.`;
}

/** The IANA zone of the browser, such as "Europe/Madrid". */
export function userTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The rule that makes tags part of the same answer, not a second request. */
export const TAG_RULE = `- Add "tags": up to ${MAX_GENERATED_TAGS} short lowercase tags for the event, in the same language as the text. An empty list when nothing fits.`;

/** How the model tells the two kinds of multi-day event apart (ADR 0032). */
export const KIND_RULE = `- Add "kind" only when startDate and endDate fall on different days; otherwise leave it out.
- kind "multiDay": the plan takes all those days, such as a festival, a conference, a camp, a course or a trip.
- kind "window": any one day of the period will do, such as a circus, an exhibition, a fair, a market or a theatre season.`;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_INSTANT =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Converts to Date only what really is one, and **only in ISO 8601**.
 *
 * Plain `new Date(text)` stopped being used because it accepts too much, and
 * unpredictably: `"June 20"` comes out as **2001**, and a date like that,
 * put into the form with no warning, gets saved with a mistake nobody
 * notices. An empty field the user fills in is better than one filled in
 * with the wrong year.
 *
 * The date-only case is built with local components: `new Date` interprets
 * `"2026-06-20"` as midnight **UTC**, which west of Greenwich falls on the
 * previous day. It is the same reason `toInputDate` does not go through
 * `toISOString()`.
 *
 * `null` with no recognisable date; otherwise, the date and whether the text
 * carried a time. That distinction lives here and isn't guessed afterward
 * from the resulting `Date`'s own components: a date-only string and one
 * with an explicit `00:00` time produce the same local instant, but mean
 * different things — all-day versus a midnight appointment.
 */
function toDate(value: unknown): { date: Date; hasTime: boolean } | null {
	if (typeof value !== "string") return null;
	const text = value.trim();

	const day = ISO_DAY.exec(text);
	if (day) {
		const [year, month, date] = [
			Number(day[1]),
			Number(day[2]),
			Number(day[3]),
		];
		const local = new Date(year, month - 1, date);
		// `new Date(26, …)` is **1926**: the constructor maps two-digit years
		// to the 20th century, and the check below would consider it valid.
		local.setFullYear(year);
		// `new Date(2026, 5, 32)` silently overflows into July.
		return local.getMonth() === month - 1 && local.getDate() === date
			? { date: local, hasTime: false }
			: null;
	}

	if (!ISO_INSTANT.test(text)) return null;
	// The prompt asks for local clock time, so a "Z" or an offset is the
	// model's slip, not a fact: read the time as the user's own.
	const instant = new Date(text.replace(/(Z|[+-]\d{2}:\d{2})$/, ""));
	return Number.isNaN(instant.getTime())
		? null
		: { date: instant, hasTime: true };
}

function parseTags(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return normalizeTags(
		value.filter((item): item is string => typeof item === "string"),
	).slice(0, MAX_GENERATED_TAGS);
}

export class GenerationError extends Error {}

/** At most this many events come back from one analysis (HU-784). */
export const MAX_GENERATED_EVENTS = 10;

/** The list the model answers with; one object for a single event (HU-784). */
export const MULTI_EVENT_RULE = `- Answer with a JSON list of event objects. A single event is a list with one object; each example answer below is one object of that list.
- Only when the source announces several separate events (a listing, a programme of different events, a thread, a list of dates for different events) add one object per event, in the order they appear, at most ${MAX_GENERATED_EVENTS}. One event with several days or sessions is still one object.`;

/**
 * What a list answer parses to: every event, and none of a single event's
 * fields, so a caller has to tell the two apart before reading one.
 */
export type GeneratedEvents = GeneratedEvent[] & {
	readonly [K in keyof GeneratedEvent]?: never;
};

/** One analysis: its first event, and every event when it found several. */
export type GeneratedAnalysis = GeneratedEvent & { events?: GeneratedEvent[] };

/**
 * A single event keeps today's shape; several carry the whole list for the
 * person to review. No event at all is an answer that could not be read.
 */
export function toAnalysis(events: GeneratedEvent[]): GeneratedAnalysis {
	const [first] = events;
	if (!first) throw new GenerationError("The model did not return a title.");
	return events.length > 1 ? { ...first, events } : first;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(stripCodeFence(text));
	} catch {
		// Rethrown as the error type the UI knows how to show.
		throw new GenerationError("The model did not return valid JSON.");
	}
}

/**
 * Interprets the model's response: a single event for an object, every
 * valid event for a list (HU-784).
 *
 * Even when structured output is requested, the model can return text that
 * is not valid JSON; and Gemini Nano, being considerably smaller, fails
 * more often. That is why the parsing is defensive and the result always
 * goes through the person to review before saving.
 */
export function parseGeneratedEvent(
	text: string,
): GeneratedEvent | GeneratedEvents {
	const raw = parseJson(text);
	return Array.isArray(raw) ? (eventsOf(raw) as GeneratedEvents) : eventOf(raw);
}

/** Every event in the answer, as a list: one for a single object. */
export function parseGeneratedEvents(text: string): GeneratedEvent[] {
	const raw = parseJson(text);
	return Array.isArray(raw) ? eventsOf(raw) : [eventOf(raw)];
}

/**
 * The list's valid entries, capped. An entry without a title is dropped,
 * not fatal: the others are still events. A list with entries but none of
 * them an event is an answer that could not be read. Some models serialise
 * each entry as a JSON string inside the list, so a string is read as one.
 */
function eventsOf(entries: unknown[]): GeneratedEvent[] {
	const events: GeneratedEvent[] = [];
	for (const entry of entries) {
		if (events.length === MAX_GENERATED_EVENTS) break;
		const event = validEntry(entry);
		if (event) events.push(event);
	}
	if (entries.length > 0 && events.length === 0) {
		throw new GenerationError("The model returned no valid event.");
	}
	return events;
}

function validEntry(entry: unknown): GeneratedEvent | undefined {
	try {
		return eventOf(typeof entry === "string" ? parseJson(entry) : entry);
	} catch (cause) {
		if (cause instanceof GenerationError) return undefined;
		throw cause;
	}
}

function eventOf(raw: unknown): GeneratedEvent {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new GenerationError("The model did not return an object.");
	}

	const record = raw as Record<string, unknown>;
	const asText = (key: string) =>
		typeof record[key] === "string" ? (record[key] as string) : "";

	const title = asText("title").trim();
	if (title === "") {
		throw new GenerationError("The model did not return a title.");
	}

	const start = toDate(record["startDate"]);
	const parsedEnd = toDate(record["endDate"]);
	// A time with no end time is not an instant: the model repeats the start in
	// the end, and an event that lasts zero minutes is no use in a calendar.
	// It lasts an hour, which the person adjusts in the editor if it is wrong.
	const end =
		start?.hasTime &&
		parsedEnd?.hasTime &&
		parsedEnd.date.getTime() === start.date.getTime()
			? { ...parsedEnd, date: defaultEnd(start.date, false) }
			: parsedEnd;

	// HU-786: an event never has only a start. The prompt still lets the model
	// leave an open-ended end empty; the code completes it with the editor's
	// own defaults, and the person adjusts it before saving.
	const event = completeEnd({
		title,
		description: asText("description"),
		location: asText("location"),
		startDate: start?.date ?? null,
		endDate: afterStart(start?.date ?? null, end?.date ?? null),
		tags: parseTags(record["tags"]),
		allDay: !(start?.hasTime || end?.hasTime),
		...infoUrlOf(asText("infoUrl").trim()),
	});
	return { ...event, ...kindOf(record["kind"], event) };
}

/** A known kind, and only where the question makes sense: several days. */
function kindOf(
	value: unknown,
	period: Pick<GeneratedEvent, "startDate" | "endDate">,
): { kind?: EventKind } {
	const known = value === "multiDay" || value === "window";
	return known && isMultiDaySpan(period) ? { kind: value } : {};
}

/** The link only when it is one the event may store. */
function infoUrlOf(url: string): { infoUrl?: string } {
	return url.length <= MAX_URL_LENGTH && isHttpUrl(url) ? { infoUrl: url } : {};
}

/** The calendar day alone: a same-day end with an earlier time is not before. */
function startOfDay(date: Date): number {
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
	).getTime();
}

/**
 * A poster that says "20 NOV - 06 ENE" has no year, and the model can give both
 * dates the same one: an end before the start. When one more year puts it
 * after the start, that is what the poster meant; otherwise it is left as it
 * came, for the person to see in the editor. It applies only when both dates
 * share the year.
 */
function afterStart(start: Date | null, end: Date | null): Date | null {
	if (!start || !end || startOfDay(end) >= startOfDay(start)) return end;
	// Only the year the model repeated is fixed: an end in another year is a
	// year the source or the model chose on purpose.
	if (end.getFullYear() !== start.getFullYear()) return end;
	const next = new Date(
		end.getFullYear() + 1,
		end.getMonth(),
		end.getDate(),
		end.getHours(),
		end.getMinutes(),
	);
	// 29 February has no twin the next year: `Date` would slide it to 1 March,
	// a date the source never gave.
	if (next.getMonth() !== end.getMonth()) return end;
	return startOfDay(next) >= startOfDay(start) ? next : end;
}
