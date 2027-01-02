import { expect, test } from "vitest";
import { dateRules, parseGeneratedEvent } from "./generated-event.js";
import { openingHoursSchema } from "./opening-hours.js";

const TODAY = new Date(2026, 11, 25);
const TIME_ZONE = "Europe/Madrid";

function linesMatching(text: string, pattern: RegExp): string {
	return text
		.split("\n")
		.filter((line) => pattern.test(line))
		.join("\n");
}

function kindOf(event: object): unknown {
	return (event as { kind?: unknown }).kind;
}

function shiftsOf(event: object): unknown {
	return (event as { shifts?: unknown }).shifts;
}

function closedDaysOf(event: object): unknown {
	return (event as { closedDays?: unknown }).closedDays;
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

// ── parseGeneratedEvent: shifts and closedDays (HU-1046) ────────────────────

test("parseGeneratedEvent keeps valid shifts and closedDays as local dates", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Exposición de verano",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			kind: "window",
			shifts: [
				{
					startDate: "2026-06-01",
					endDate: "2026-06-30",
					weekdays: [2, 3, 4, 5],
					opens: "10:00",
					closes: "14:00",
				},
				{
					startDate: "2026-06-20",
					endDate: "2026-06-20",
					weekdays: [6],
					opens: "17:00",
					closes: "21:00",
				},
			],
			closedDays: ["2026-06-08", "2026-06-15"],
		}),
	);

	expect(shiftsOf(result)).toEqual([
		{
			startDate: new Date(2026, 5, 1),
			endDate: new Date(2026, 5, 30),
			weekdays: [2, 3, 4, 5],
			opens: "10:00",
			closes: "14:00",
		},
		{
			startDate: new Date(2026, 5, 20),
			endDate: new Date(2026, 5, 20),
			weekdays: [6],
			opens: "17:00",
			closes: "21:00",
		},
	]);
	expect(closedDaysOf(result)).toEqual([
		new Date(2026, 5, 8),
		new Date(2026, 5, 15),
	]);
	expect(
		openingHoursSchema().safeParse({
			shifts: shiftsOf(result),
			closedDays: closedDaysOf(result),
		}).success,
	).toBe(true);
});

test("parseGeneratedEvent keeps valid shifts and closedDays when kind is omitted", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Museo temporal",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			shifts: [
				{
					startDate: "2026-06-01",
					endDate: "2026-06-30",
					weekdays: [1, 3, 5],
					opens: "09:30",
					closes: "13:30",
				},
			],
			closedDays: ["2026-06-10"],
		}),
	);

	expect(shiftsOf(result)).toEqual([
		{
			startDate: new Date(2026, 5, 1),
			endDate: new Date(2026, 5, 30),
			weekdays: [1, 3, 5],
			opens: "09:30",
			closes: "13:30",
		},
	]);
	expect(closedDaysOf(result)).toEqual([new Date(2026, 5, 10)]);
});

test("parseGeneratedEvent discards invalid shifts while keeping valid ones", () => {
	const validShift = {
		startDate: "2026-06-01",
		endDate: "2026-06-30",
		weekdays: [1, 2, 3, 4, 5],
		opens: "10:00",
		closes: "14:00",
	};

	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Exposición",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			kind: "window",
			shifts: [
				{ ...validShift, startDate: "2026-06-15", endDate: "2026-06-10" },
				{ ...validShift, startDate: "20 de junio" },
				{ ...validShift, endDate: "2026-06-32" },
				{ ...validShift, weekdays: [] },
				{ ...validShift, weekdays: [-1] },
				{ ...validShift, weekdays: [7] },
				{ ...validShift, weekdays: [1.5] },
				{ ...validShift, weekdays: ["monday"] },
				{ ...validShift, opens: "9:00" },
				{ ...validShift, closes: "24:00" },
				{ ...validShift, opens: "10:60" },
				{ ...validShift, opens: "14:00", closes: "14:00" },
				{ ...validShift, opens: "18:00", closes: "12:00" },
				null,
				"10:00-14:00",
				validShift,
			],
		}),
	);

	expect(shiftsOf(result)).toEqual([
		{
			startDate: new Date(2026, 5, 1),
			endDate: new Date(2026, 5, 30),
			weekdays: [1, 2, 3, 4, 5],
			opens: "10:00",
			closes: "14:00",
		},
	]);
});

test("parseGeneratedEvent discards invalid closedDays while keeping valid ones", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Exposición",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			kind: "window",
			closedDays: [
				"2026-06-08",
				"25 de junio",
				"2026-02-30",
				"",
				null,
				42,
				"2026-06-15",
			],
		}),
	);

	expect(closedDaysOf(result)).toEqual([
		new Date(2026, 5, 8),
		new Date(2026, 5, 15),
	]);
});

test("parseGeneratedEvent drops shifts and closedDays when malformed or all invalid", () => {
	const nonArray = parseGeneratedEvent(
		JSON.stringify({
			title: "Exposición",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			kind: "window",
			shifts: "Mon-Fri 10:00-14:00",
			closedDays: "2026-06-08",
		}),
	);
	const allInvalid = parseGeneratedEvent(
		JSON.stringify({
			title: "Exposición",
			startDate: "2026-06-01",
			endDate: "2026-06-30",
			kind: "window",
			shifts: [
				{
					startDate: "2026-06-01",
					endDate: "2026-06-30",
					weekdays: [],
					opens: "10:00",
					closes: "14:00",
				},
			],
			closedDays: ["not-a-date", "2026-02-30"],
		}),
	);

	expect(shiftsOf(nonArray) ?? []).toEqual([]);
	expect(closedDaysOf(nonArray) ?? []).toEqual([]);
	expect(shiftsOf(allInvalid) ?? []).toEqual([]);
	expect(closedDaysOf(allInvalid) ?? []).toEqual([]);
});

test("parseGeneratedEvent discards shifts and closedDays on multiDay events (ADR 0041)", () => {
	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Festival",
			startDate: "2026-07-07",
			endDate: "2026-07-10",
			kind: "multiDay",
			shifts: [
				{
					startDate: "2026-07-07",
					endDate: "2026-07-10",
					weekdays: [2, 3, 4, 5],
					opens: "10:00",
					closes: "20:00",
				},
			],
			closedDays: ["2026-07-08"],
		}),
	);

	expect(kindOf(result)).toBe("multiDay");
	expect(shiftsOf(result) ?? []).toEqual([]);
	expect(closedDaysOf(result) ?? []).toEqual([]);
});

test("parseGeneratedEvent caps shifts at 10 and closedDays at 100 (ADR 0041)", () => {
	const manyShifts = Array.from({ length: 12 }, (_, index) => ({
		startDate: "2026-06-01",
		endDate: "2026-06-30",
		weekdays: [1],
		opens: `${String(8 + index).padStart(2, "0")}:00`,
		closes: `${String(9 + index).padStart(2, "0")}:00`,
	}));
	const manyClosedDays = Array.from({ length: 105 }, (_, index) => {
		const date = new Date(2026, 0, 1 + index);
		const year = date.getFullYear();
		const month = String(date.getMonth() + 1).padStart(2, "0");
		const day = String(date.getDate()).padStart(2, "0");
		return `${year}-${month}-${day}`;
	});

	const result = parseGeneratedEvent(
		JSON.stringify({
			title: "Temporada",
			startDate: "2026-01-01",
			endDate: "2026-12-31",
			kind: "window",
			shifts: manyShifts,
			closedDays: manyClosedDays,
		}),
	);

	expect(shiftsOf(result)).toHaveLength(10);
	expect(closedDaysOf(result)).toHaveLength(100);
});
