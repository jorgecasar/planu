import { expect, test } from "vitest";

const MODULE_PATH: string = "./date-ranges.js";

type DateRangePreset = "weekend" | "month";

interface DateRangesModule {
	rangeFor?: (preset: DateRangePreset, today: Date) => { from: Date; to: Date };
}

function localParts(date: Date | undefined) {
	if (!date) return undefined;
	return {
		year: date.getFullYear(),
		month: date.getMonth() + 1,
		day: date.getDate(),
		hours: date.getHours(),
		minutes: date.getMinutes(),
		seconds: date.getSeconds(),
	};
}

test("exports rangeFor from domain/date-ranges", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	expect(m).toBeDefined();
	expect(typeof m?.rangeFor).toBe("function");
});

test("weekend from a weekday returns the upcoming Saturday through Sunday", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const monday = m?.rangeFor?.("weekend", new Date(2026, 5, 8, 9, 15));
	const wednesday = m?.rangeFor?.("weekend", new Date(2026, 5, 10, 14, 30));
	const friday = m?.rangeFor?.("weekend", new Date(2026, 5, 12, 22, 45));

	const expectedFrom = {
		year: 2026,
		month: 6,
		day: 13,
		hours: 0,
		minutes: 0,
		seconds: 0,
	};
	const expectedTo = {
		year: 2026,
		month: 6,
		day: 14,
		hours: 23,
		minutes: 59,
		seconds: 59,
	};

	expect(localParts(monday?.from)).toEqual(expectedFrom);
	expect(localParts(monday?.to)).toEqual(expectedTo);
	expect(localParts(wednesday?.from)).toEqual(expectedFrom);
	expect(localParts(wednesday?.to)).toEqual(expectedTo);
	expect(localParts(friday?.from)).toEqual(expectedFrom);
	expect(localParts(friday?.to)).toEqual(expectedTo);
});

test("weekend on a Saturday returns that same Saturday through Sunday", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const range = m?.rangeFor?.("weekend", new Date(2026, 5, 13, 18, 20));

	expect(localParts(range?.from)).toEqual({
		year: 2026,
		month: 6,
		day: 13,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(range?.to)).toEqual({
		year: 2026,
		month: 6,
		day: 14,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});
});

test("weekend on a Sunday returns the current Saturday through Sunday", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const range = m?.rangeFor?.("weekend", new Date(2026, 5, 14, 11, 5));

	expect(localParts(range?.from)).toEqual({
		year: 2026,
		month: 6,
		day: 13,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(range?.to)).toEqual({
		year: 2026,
		month: 6,
		day: 14,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});
});

test("weekend handles month and year boundaries", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	// Friday 2026-07-31 -> Saturday 2026-08-01 to Sunday 2026-08-02
	const endOfJuly = m?.rangeFor?.("weekend", new Date(2026, 6, 31, 12, 0));
	// Sunday 2026-11-01 -> Saturday 2026-10-31 to Sunday 2026-11-01
	const firstOfNov = m?.rangeFor?.("weekend", new Date(2026, 10, 1, 10, 0));
	// Thursday 2026-12-31 -> Saturday 2027-01-02 to Sunday 2027-01-03
	const endOfYear = m?.rangeFor?.("weekend", new Date(2026, 11, 31, 16, 0));

	expect(localParts(endOfJuly?.from)).toEqual({
		year: 2026,
		month: 8,
		day: 1,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(endOfJuly?.to)).toEqual({
		year: 2026,
		month: 8,
		day: 2,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});

	expect(localParts(firstOfNov?.from)).toEqual({
		year: 2026,
		month: 10,
		day: 31,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(firstOfNov?.to)).toEqual({
		year: 2026,
		month: 11,
		day: 1,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});

	expect(localParts(endOfYear?.from)).toEqual({
		year: 2027,
		month: 1,
		day: 2,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(endOfYear?.to)).toEqual({
		year: 2027,
		month: 1,
		day: 3,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});
});

test("month runs from today through the last day of the month", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const midMonth = m?.rangeFor?.("month", new Date(2026, 5, 10, 15, 30));
	const lastDay = m?.rangeFor?.("month", new Date(2026, 5, 30, 21, 0));

	expect(localParts(midMonth?.from)).toEqual({
		year: 2026,
		month: 6,
		day: 10,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(midMonth?.to)).toEqual({
		year: 2026,
		month: 6,
		day: 30,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});

	expect(localParts(lastDay?.from)).toEqual({
		year: 2026,
		month: 6,
		day: 30,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(lastDay?.to)).toEqual({
		year: 2026,
		month: 6,
		day: 30,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});
});

test("month handles February in leap and non-leap years and December", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const feb2026 = m?.rangeFor?.("month", new Date(2026, 1, 10, 8, 0));
	const feb2028 = m?.rangeFor?.("month", new Date(2028, 1, 10, 8, 0));
	const dec2026 = m?.rangeFor?.("month", new Date(2026, 11, 20, 8, 0));

	expect(localParts(feb2026?.from)).toEqual({
		year: 2026,
		month: 2,
		day: 10,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(feb2026?.to)).toEqual({
		year: 2026,
		month: 2,
		day: 28,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});

	expect(localParts(feb2028?.from)).toEqual({
		year: 2028,
		month: 2,
		day: 10,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(feb2028?.to)).toEqual({
		year: 2028,
		month: 2,
		day: 29,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});

	expect(localParts(dec2026?.from)).toEqual({
		year: 2026,
		month: 12,
		day: 20,
		hours: 0,
		minutes: 0,
		seconds: 0,
	});
	expect(localParts(dec2026?.to)).toEqual({
		year: 2026,
		month: 12,
		day: 31,
		hours: 23,
		minutes: 59,
		seconds: 59,
	});
});

test("rangeFor does not mutate the input date", async () => {
	const m = (await import(/* @vite-ignore */ MODULE_PATH).catch(
		() => undefined,
	)) as DateRangesModule | undefined;
	const today = new Date(2026, 5, 10, 17, 42, 13, 500);
	const originalTime = today.getTime();

	const weekend = m?.rangeFor?.("weekend", today);
	const month = m?.rangeFor?.("month", today);

	expect(weekend).toBeDefined();
	expect(month).toBeDefined();
	expect(today.getTime()).toBe(originalTime);
});
