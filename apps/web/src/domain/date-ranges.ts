export type DateRangePreset = "weekend" | "month";

/** Days from `today` to its weekend's Saturday; on a Sunday that is yesterday. */
function daysToSaturday(today: Date): number {
	const weekday = today.getDay();
	return weekday === 0 ? -1 : 6 - weekday;
}

/** Whole local days, built from calendar parts so DST never shifts them. */
export function rangeFor(
	preset: DateRangePreset,
	today: Date,
): { from: Date; to: Date } {
	const year = today.getFullYear();
	const month = today.getMonth();
	const day = today.getDate();

	if (preset === "month") {
		return {
			from: new Date(year, month, day),
			// Day 0 of the next month is the last day of this one.
			to: new Date(year, month + 1, 0, 23, 59, 59),
		};
	}

	const saturday = day + daysToSaturday(today);
	return {
		from: new Date(year, month, saturday),
		to: new Date(year, month, saturday + 1, 23, 59, 59),
	};
}
