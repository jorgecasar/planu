import { expect, test } from "vitest";
import {
	dateRules,
	type GeneratedEvent,
	parseGeneratedEvent,
} from "./generated-event.js";

const TODAY = new Date(2026, 11, 25);
const TIME_ZONE = "Europe/Madrid";

function linesMatching(text: string, pattern: RegExp): string {
	return text
		.split("\n")
		.filter((line) => pattern.test(line))
		.join("\n");
}

function kindOf(event: GeneratedEvent): unknown {
	return (event as { kind?: unknown }).kind;
}

test("dateRules covers events with several sessions or ranges from first start to last end", () => {
	const sessionLines = linesMatching(dateRules(TODAY, TIME_ZONE), /sessions?/i);

	expect(sessionLines).toMatch(/several|multiple/i);
	expect(sessionLines).toMatch(/ranges?/i);
	expect(sessionLines).toMatch(/first\b.*\bsession|\bsession\b.*\bfirst/i);
	expect(sessionLines).toMatch(/\bstart\b/i);
	expect(sessionLines).toMatch(/last day/i);
	expect(sessionLines).toMatch(
		/\b(last|latest|final)\b.*\b(end|closing)\b|\b(end|closing)\b.*\b(last|latest|final)\b/i,
	);
});

test("dateRules forbids putting end on the same day when structured data spans different days", () => {
	const structuredLines = linesMatching(
		dateRules(TODAY, TIME_ZONE),
		/structured/i,
	);

	expect(structuredLines).toContain("startDate");
	expect(structuredLines).toContain("endDate");
	expect(structuredLines).toMatch(/different days?/i);
	expect(structuredLines).toMatch(/\b(not|never|don't|do not)\b.*\bsame day/i);
});

test("dateRules keeps schedules and closed days in the description", () => {
	const descriptionLines = linesMatching(
		dateRules(TODAY, TIME_ZONE),
		/description/i,
	);

	expect(descriptionLines).toMatch(/schedules?|hours|timetables?/i);
	expect(descriptionLines).toMatch(
		/closed\s+days?|days?\b[^.]*\bclosed|closing\s+days?/i,
	);
	expect(descriptionLines).toMatch(/keep|preserve|include|retain|leave/i);
});

test("dateRules applies the one-hour rule only to a single date with a time and no end", () => {
	const oneHourLines = linesMatching(dateRules(TODAY, TIME_ZONE), /one hour/i);

	expect(oneHourLines).toMatch(/single date with a time and no end/i);
	expect(oneHourLines).toMatch(/plus one hour/i);
	expect(oneHourLines).toMatch(/\bonly\b/i);
});

// ── parseGeneratedEvent: kind (HU-923) ──────────────────────────────────────

test.each(["multiDay", "window"] as const)(
	"parseGeneratedEvent keeps valid kind %j on an all-day multi-day event",
	(kind) => {
		const result = parseGeneratedEvent(
			JSON.stringify({
				title: "Festival",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				kind,
			}),
		);

		expect(kindOf(result)).toBe(kind);
	},
);

test.each(["multiDay", "window"] as const)(
	"parseGeneratedEvent keeps valid kind %j on a timed multi-day event",
	(kind) => {
		const result = parseGeneratedEvent(
			JSON.stringify({
				title: "Congreso",
				startDate: "2026-07-07T09:00",
				endDate: "2026-07-10T18:00",
				kind,
			}),
		);

		expect(kindOf(result)).toBe(kind);
	},
);

test("parseGeneratedEvent keeps valid kind when a cross-year range resolves to multiple days", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Circo Price en Navidad",
			startDate: "2026-11-20",
			endDate: "2026-01-06",
			kind: "window",
		}),
	);

	expect(result.endDate).toEqual(new Date(2027, 0, 6));
	expect(kindOf(result)).toBe("window");
});

test.each([
	undefined,
	null,
	"",
	"single",
	"festival",
	"MULTIDAY",
	"WINDOW",
	42,
	true,
	"__proto__",
])(
	"parseGeneratedEvent omits invalid or missing kind %j even on a multi-day event",
	(kind) => {
		const result = parseGeneratedEvent(
			JSON.stringify({
				title: "Festival",
				startDate: "2026-07-07",
				endDate: "2026-07-10",
				...(kind === undefined ? {} : { kind }),
			}),
		);

		expect(result).not.toHaveProperty("kind");
		expect(kindOf(result)).toBeUndefined();
	},
);

test.each(["multiDay", "window"] as const)(
	"parseGeneratedEvent omits valid kind %j when the event does not span multiple days",
	(kind) => {
		const nonMultiDayCases = [
			{
				label: "same-day all-day",
				payload: {
					title: "Feria",
					startDate: "2026-06-20",
					endDate: "2026-06-20",
					kind,
				},
			},
			{
				label: "same-day timed",
				payload: {
					title: "Cena",
					startDate: "2026-06-20T18:00",
					endDate: "2026-06-20T22:00",
					kind,
				},
			},
			{
				label: "start only all-day",
				payload: {
					title: "Feria",
					startDate: "2026-06-20",
					kind,
				},
			},
			{
				label: "start only timed",
				payload: {
					title: "Cena",
					startDate: "2026-06-20T18:00",
					kind,
				},
			},
			{
				label: "end only (deadline)",
				payload: {
					title: "Plazo",
					startDate: "",
					endDate: "2026-06-30",
					kind,
				},
			},
			{
				label: "no dates",
				payload: {
					title: "Concierto",
					kind,
				},
			},
			{
				label: "inverted dates across years",
				payload: {
					title: "Concierto",
					startDate: "2026-11-20",
					endDate: "2025-12-31",
					kind,
				},
			},
		];

		for (const { label, payload } of nonMultiDayCases) {
			const result = parseGeneratedEvent(JSON.stringify(payload));
			expect(result, label).not.toHaveProperty("kind");
		}
	},
);
