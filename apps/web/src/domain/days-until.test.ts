import { expect, test } from "vitest";

type DaysUntilFn = (date: Date, now: Date, timeZone?: string) => number;

const DAYS_UNTIL_MODULE = ["./", "days-until.js"].join("");

async function loadDaysUntil(): Promise<DaysUntilFn | undefined> {
	try {
		const mod = (await import(/* @vite-ignore */ DAYS_UNTIL_MODULE)) as {
			daysUntil?: DaysUntilFn;
		};
		return mod.daysUntil;
	} catch {
		return undefined;
	}
}

test("returns 0 for two instants on the same local calendar day", async () => {
	const daysUntil = await loadDaysUntil();
	expect(daysUntil).toBeTypeOf("function");
	expect(
		daysUntil?.(new Date(2026, 4, 14, 23, 55), new Date(2026, 4, 14, 0, 5)),
	).toBe(0);
	expect(
		daysUntil?.(new Date(2026, 4, 14, 0, 5), new Date(2026, 4, 14, 23, 55)),
	).toBe(0);
});

test("returns 1 for tomorrow and positive counts across month and year boundaries", async () => {
	const daysUntil = await loadDaysUntil();
	expect(daysUntil).toBeTypeOf("function");
	expect(
		daysUntil?.(new Date(2026, 4, 15, 9, 0), new Date(2026, 4, 14, 22, 0)),
	).toBe(1);
	expect(
		daysUntil?.(new Date(2026, 4, 19, 18, 0), new Date(2026, 4, 14, 10, 0)),
	).toBe(5);
	expect(
		daysUntil?.(new Date(2027, 0, 1, 8, 0), new Date(2026, 11, 31, 23, 0)),
	).toBe(1);
	expect(
		daysUntil?.(new Date(2027, 0, 2, 12, 0), new Date(2026, 11, 30, 12, 0)),
	).toBe(3);
});

test("returns negative counts for past calendar days", async () => {
	const daysUntil = await loadDaysUntil();
	expect(daysUntil).toBeTypeOf("function");
	expect(
		daysUntil?.(new Date(2026, 4, 13, 23, 0), new Date(2026, 4, 14, 1, 0)),
	).toBe(-1);
	expect(
		daysUntil?.(new Date(2026, 4, 7, 12, 0), new Date(2026, 4, 14, 12, 0)),
	).toBe(-7);
});

test("does not shift the count across spring-forward or fall-back DST changes", async () => {
	const daysUntil = await loadDaysUntil();
	expect(daysUntil).toBeTypeOf("function");
	// Europe/Madrid spring-forward on 2026-03-29 (23-hour day)
	expect(
		daysUntil?.(
			new Date("2026-03-29T10:00:00Z"),
			new Date(2026, 2, 28, 12, 0),
			"Europe/Madrid",
		),
	).toBe(1);
	expect(
		daysUntil?.(
			new Date("2026-03-30T10:00:00Z"),
			new Date(2026, 2, 28, 12, 0),
			"Europe/Madrid",
		),
	).toBe(2);
	// Europe/Madrid fall-back on 2026-10-25 (25-hour day)
	expect(
		daysUntil?.(
			new Date("2026-10-25T10:00:00Z"),
			new Date(2026, 9, 24, 12, 0),
			"Europe/Madrid",
		),
	).toBe(1);
	expect(
		daysUntil?.(
			new Date("2026-10-26T10:00:00Z"),
			new Date(2026, 9, 24, 12, 0),
			"Europe/Madrid",
		),
	).toBe(2);
	// America/New_York spring-forward on 2026-03-08 and fall-back on 2026-11-01
	expect(
		daysUntil?.(
			new Date("2026-03-08T15:00:00Z"),
			new Date(2026, 2, 7, 12, 0),
			"America/New_York",
		),
	).toBe(1);
	expect(
		daysUntil?.(
			new Date("2026-11-01T15:00:00Z"),
			new Date(2026, 9, 31, 12, 0),
			"America/New_York",
		),
	).toBe(1);
});

test("evaluates the target date in the given timeZone against the viewer's local day", async () => {
	const daysUntil = await loadDaysUntil();
	expect(daysUntil).toBeTypeOf("function");
	// 2026-07-03T22:30:00Z is 2026-07-04 in Europe/Madrid (UTC+2)
	// and 2026-07-03 in America/Los_Angeles (UTC-7).
	const instant = new Date("2026-07-03T22:30:00Z");
	const localNow = new Date(2026, 6, 3, 12, 0);

	expect(daysUntil?.(instant, localNow, "Europe/Madrid")).toBe(1);
	expect(daysUntil?.(instant, localNow, "America/Los_Angeles")).toBe(0);
});
