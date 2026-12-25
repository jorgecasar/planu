import { expect, test } from "vitest";
import { dateRules } from "./generated-event.js";

const TODAY = new Date(2026, 11, 25);
const TIME_ZONE = "Europe/Madrid";

function linesMatching(text: string, pattern: RegExp): string {
	return text
		.split("\n")
		.filter((line) => pattern.test(line))
		.join("\n");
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
