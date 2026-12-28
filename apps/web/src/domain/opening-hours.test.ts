import { describe, expect, test } from "vitest";

/** `weekdays` follow `Date.getDay()`: 0 is Sunday. */
type Shift = {
	startDate: Date;
	endDate: Date;
	weekdays: number[];
	opens: string;
	closes: string;
};

type OpeningHours = { shifts: Shift[]; closedDays: Date[] };

type OpeningHoursModule = {
	openingHoursSchema?: () => {
		safeParse: (value: unknown) => { success: boolean; data?: OpeningHours };
	};
	isOpenAt?: (
		event: { kind?: "multiDay" | "window" | undefined },
		hours: OpeningHours,
		at: Date,
	) => boolean;
	/** HU-1044: whether planning at this moment should warn about opening hours. */
	shouldWarnOutsideHours?: (
		event: { kind?: "multiDay" | "window" | undefined },
		hours: OpeningHours | undefined,
		at: Date,
	) => boolean;
};

const MODULE = "./opening-hours.js";

async function loadOpeningHours(): Promise<OpeningHoursModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as OpeningHoursModule;
	} catch {
		// Module does not exist yet before implementation.
		return {};
	}
}

/** Local date and time, so assertions don't depend on the runner's zone. */
const at = (
	year: number,
	month: number,
	dayOfMonth: number,
	hour = 0,
	minute = 0,
) => new Date(year, month - 1, dayOfMonth, hour, minute);

// January 2027: the 4th is a Monday.
const shift = (overrides: Partial<Shift> = {}): Shift => ({
	startDate: at(2027, 1, 4),
	endDate: at(2027, 1, 15),
	weekdays: [1, 3, 5],
	opens: "10:00",
	closes: "14:00",
	...overrides,
});

const hours = (overrides: Partial<OpeningHours> = {}): OpeningHours => ({
	shifts: [shift()],
	closedDays: [],
	...overrides,
});

const periodEvent = { kind: "window" } as const;

test("the opening hours module exports the schema and the question", async () => {
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"openingHoursSchema",
	);
	await expect(import(/* @vite-ignore */ MODULE)).resolves.toHaveProperty(
		"isOpenAt",
	);
});

describe("openingHoursSchema", () => {
	test("accepts shifts and closed days, and keeps them", async () => {
		const { openingHoursSchema } = await loadOpeningHours();
		const value = hours({ closedDays: [at(2027, 1, 6)] });

		expect(openingHoursSchema?.().safeParse(value)).toMatchObject({
			success: true,
			data: value,
		});
	});

	test("accepts a shift that lasts a single day", async () => {
		const { openingHoursSchema } = await loadOpeningHours();
		const value = hours({
			shifts: [shift({ startDate: at(2027, 1, 4), endDate: at(2027, 1, 4) })],
		});

		expect(openingHoursSchema?.().safeParse(value).success).toBe(true);
	});

	test.each<[string, Partial<Shift>]>([
		["an end date before the start date", { endDate: at(2027, 1, 3) }],
		["no weekdays", { weekdays: [] }],
		["a weekday below 0", { weekdays: [-1] }],
		["a weekday above 6", { weekdays: [7] }],
		["a fractional weekday", { weekdays: [1.5] }],
		["an hour that does not exist", { closes: "24:30" }],
		["a minute that does not exist", { opens: "10:60" }],
		["a time that is not HH:mm", { opens: "9:00" }],
		["an empty time", { opens: "" }],
		["a closing time equal to the opening", { closes: "10:00" }],
		["a closing time before the opening", { closes: "09:00" }],
	])("rejects a shift with %s", async (_case, overrides) => {
		const { openingHoursSchema } = await loadOpeningHours();
		const value = hours({ shifts: [shift(overrides)] });

		expect(openingHoursSchema?.().safeParse(value).success).toBe(false);
	});
});

describe("isOpenAt", () => {
	test.each<[string, Date, boolean]>([
		["is open inside the hours", at(2027, 1, 4, 12, 0), true],
		["is open at the opening minute", at(2027, 1, 4, 10, 0), true],
		["is closed a minute before opening", at(2027, 1, 4, 9, 59), false],
		["is open a minute before closing", at(2027, 1, 4, 13, 59), true],
		["is closed at the closing minute", at(2027, 1, 4, 14, 0), false],
		["is closed on a weekday without shift", at(2027, 1, 5, 12, 0), false],
		["is open on the last day of the range", at(2027, 1, 15, 12, 0), true],
		["is closed before the range", at(2027, 1, 1, 12, 0), false],
		["is closed after the range", at(2027, 1, 18, 12, 0), false],
	])("%s", async (_case, when, open) => {
		const { isOpenAt } = await loadOpeningHours();

		expect(isOpenAt?.(periodEvent, hours(), when)).toBe(open);
	});

	test("compares the range by local day, ignoring its times", async () => {
		const { isOpenAt } = await loadOpeningHours();
		const value = hours({
			shifts: [
				shift({ startDate: at(2027, 1, 4, 18), endDate: at(2027, 1, 15) }),
			],
		});

		expect([
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 11)),
			isOpenAt?.(periodEvent, value, at(2027, 1, 15, 11)),
		]).toEqual([true, true]);
	});

	test("is open in any of several shifts, closed between them", async () => {
		const { isOpenAt } = await loadOpeningHours();
		const value = hours({
			shifts: [shift(), shift({ opens: "17:00", closes: "20:00" })],
		});

		expect([
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 11)),
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 15)),
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 18)),
		]).toEqual([true, false, true]);
	});

	test("is closed all of a closed day, and open the next shift day", async () => {
		const { isOpenAt } = await loadOpeningHours();
		// 22:00 in the test zone is already the next day in UTC.
		const value = hours({
			shifts: [shift({ closes: "23:00" })],
			closedDays: [at(2027, 1, 4)],
		});

		expect([
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 12)),
			isOpenAt?.(periodEvent, value, at(2027, 1, 4, 22)),
			isOpenAt?.(periodEvent, value, at(2027, 1, 6, 12)),
		]).toEqual([false, false, true]);
	});

	test("is closed when there are no shifts", async () => {
		const { isOpenAt } = await loadOpeningHours();
		const value = hours({ shifts: [] });

		expect(isOpenAt?.(periodEvent, value, at(2027, 1, 4, 12))).toBe(false);
	});

	test("treats an event without kind as a period event", async () => {
		const { isOpenAt } = await loadOpeningHours();

		expect(isOpenAt?.({}, hours(), at(2027, 1, 4, 12))).toBe(true);
	});

	test("never applies the shifts to a multi-day event", async () => {
		const { isOpenAt } = await loadOpeningHours();
		const event = { kind: "multiDay" } as const;

		expect(isOpenAt?.(event, hours(), at(2027, 1, 4, 12))).toBe(false);
	});
});

describe("shouldWarnOutsideHours", () => {
	test("does not warn without opening hours configured", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(periodEvent, undefined, at(2027, 1, 4, 12)),
		).toBe(false);
	});

	test("does not warn inside a shift", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(periodEvent, hours(), at(2027, 1, 4, 12, 0)),
		).toBe(false);
	});

	test("warns before opening", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(periodEvent, hours(), at(2027, 1, 4, 9, 59)),
		).toBe(true);
	});

	test("warns at the closing minute", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(periodEvent, hours(), at(2027, 1, 4, 14, 0)),
		).toBe(true);
	});

	test("warns on a weekday without a shift", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(periodEvent, hours(), at(2027, 1, 5, 12, 0)),
		).toBe(true);
	});

	test("warns on a closed day", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();
		const value = hours({ closedDays: [at(2027, 1, 4)] });

		expect(
			shouldWarnOutsideHours?.(periodEvent, value, at(2027, 1, 4, 12)),
		).toBe(true);
	});

	test("does not warn the next shift day after a closed day", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();
		const value = hours({ closedDays: [at(2027, 1, 4)] });

		expect(
			shouldWarnOutsideHours?.(periodEvent, value, at(2027, 1, 6, 12)),
		).toBe(false);
	});

	test("warns when there are no shifts", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();

		expect(
			shouldWarnOutsideHours?.(
				periodEvent,
				hours({ shifts: [] }),
				at(2027, 1, 4, 12),
			),
		).toBe(true);
	});

	test("does not warn a multi-day event", async () => {
		const { shouldWarnOutsideHours } = await loadOpeningHours();
		const event = { kind: "multiDay" } as const;

		expect(shouldWarnOutsideHours?.(event, hours(), at(2027, 1, 4, 12))).toBe(
			false,
		);
	});
});
