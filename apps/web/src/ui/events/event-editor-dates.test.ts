// Covers the event editor date calculation module.
import { expect, test } from "vitest";
import type { DateFields } from "../../domain/date-fields.js";

const source = {
	day: new Date(2026, 6, 7),
	startDate: new Date(2026, 6, 7, 10, 0),
	endDate: new Date(2026, 6, 7, 11, 0),
	allDay: false,
};

test("shownDates builds editor date fields from the draft source", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-dates.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-dates.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"shownDates",
	);
	const { shownDates } = (await import(/* @vite-ignore */ modulePath)) as {
		shownDates: (s: typeof source) => DateFields;
	};

	const result = shownDates(source);
	expect(result).toEqual({
		startDate: "2026-07-07",
		startTime: "10:00",
		endDate: "2026-07-07",
		endTime: "11:00",
	});
});

test("initialEndIsAuto is true when there is no end date", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-dates.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-dates.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"initialEndIsAuto",
	);
	const { initialEndIsAuto } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		initialEndIsAuto: (s: { endDate?: unknown }) => boolean;
	};

	expect(initialEndIsAuto({ endDate: undefined })).toBe(true);
	expect(initialEndIsAuto({ endDate: new Date(2026, 6, 7) })).toBe(false);
});

test("applyEditorDateChange follows start for an auto end", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-dates.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-dates.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"applyEditorDateChange",
	);
	const { applyEditorDateChange } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		applyEditorDateChange: (
			current: DateFields,
			name: keyof DateFields,
			value: string,
			options: { endIsAuto: boolean; oneDay: boolean },
		) => {
			value: string;
			next: DateFields;
			endIsAuto: boolean;
			corrected: boolean;
		};
	};

	const result = applyEditorDateChange(
		{
			startDate: "2026-07-07",
			startTime: "10:00",
			endDate: "2026-07-07",
			endTime: "11:00",
		},
		"startDate",
		"2026-07-08",
		{ endIsAuto: true, oneDay: false },
	);

	expect(result.next.startDate).toBe("2026-07-08");
	expect(result.next.endDate).toBe("2026-07-08");
	expect(result.endIsAuto).toBe(true);
});

test("readEditorPeriod reads a one-day period from the current end", async () => {
	expect(Object.keys(import.meta.glob("./event-editor-dates.ts"))).toHaveLength(
		1,
	);
	const modulePath = "./event-editor-dates.js";
	await expect(import(/* @vite-ignore */ modulePath)).resolves.toHaveProperty(
		"readEditorPeriod",
	);
	const { readEditorPeriod } = (await import(
		/* @vite-ignore */ modulePath
	)) as {
		readEditorPeriod: (
			how: "single" | "multiDay" | "window",
			text: (key: string) => string,
			current: DateFields,
		) => { startDate: Date | null; endDate: Date | null; allDay: boolean };
	};

	const period = readEditorPeriod(
		"single",
		(key) =>
			({
				startDate: "2026-07-07",
				startTime: "",
				endDate: "",
				endTime: "",
			})[key] ?? "",
		{
			startDate: "2026-07-07",
			startTime: "",
			endDate: "2026-07-07",
			endTime: "",
		},
	);

	expect(period.allDay).toBe(true);
	expect(period.startDate?.toISOString()).toBe(
		new Date("2026-07-07T00:00:00").toISOString(),
	);
	expect(period.endDate?.toISOString()).toBe(
		new Date("2026-07-07T00:00:00").toISOString(),
	);
});
