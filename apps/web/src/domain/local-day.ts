/** A date's local day, to compare dates regardless of their time. */
export function localDay(date: Date): number {
	return (
		date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate()
	);
}
