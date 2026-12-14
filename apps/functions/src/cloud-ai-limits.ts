/**
 * Per-user limits on cloud generations, one per time window (ADR 0027).
 *
 * The numbers come from the `cloud_ai_limits` Remote Config parameter (JSON,
 * e.g. {"hour":10,"day":50,"week":200,"month":600}) so they change without a
 * deploy. Anything missing or invalid falls back to the value here: unlike
 * the model, a limit that fails open would cost money, so the safe default
 * lives in code.
 */

export type LimitWindow = "hour" | "day" | "week" | "month";

export type Limits = Record<LimitWindow, number>;

export const LIMITS_PARAMETER = "cloud_ai_limits";

export const DEFAULT_LIMITS: Limits = {
	hour: 10,
	day: 50,
	week: 200,
	month: 600,
};

const MAX_LIMIT = 100_000;
const WINDOWS = Object.keys(DEFAULT_LIMITS) as LimitWindow[];

/** Reads the JSON; each window is taken only if it is a sane positive integer. */
export function parseLimits(raw: string): Limits {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ...DEFAULT_LIMITS };
	}
	const record =
		typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	const limits = { ...DEFAULT_LIMITS };
	for (const window of WINDOWS) {
		const value = record[window];
		if (
			typeof value === "number" &&
			Number.isInteger(value) &&
			value > 0 &&
			value <= MAX_LIMIT
		) {
			limits[window] = value;
		}
	}
	return limits;
}

/** One counter the user's generation takes a slot from. */
export interface Slot {
	window: LimitWindow;
	/** Identifies the window instance, e.g. "d20261214". */
	key: string;
	cap: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The counters a generation at `now` counts against (UTC; weeks start Monday). */
export function slotsFor(now: Date, limits: Limits): Slot[] {
	const y = now.getUTCFullYear();
	const m = pad(now.getUTCMonth() + 1);
	const d = pad(now.getUTCDate());
	const h = pad(now.getUTCHours());
	const monday = new Date(Date.UTC(y, now.getUTCMonth(), now.getUTCDate()));
	monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
	const week = `${monday.getUTCFullYear()}${pad(monday.getUTCMonth() + 1)}${pad(monday.getUTCDate())}`;
	return [
		{ window: "hour", key: `h${y}${m}${d}${h}`, cap: limits.hour },
		{ window: "day", key: `d${y}${m}${d}`, cap: limits.day },
		{ window: "week", key: `w${week}`, cap: limits.week },
		{ window: "month", key: `m${y}${m}`, cap: limits.month },
	];
}
