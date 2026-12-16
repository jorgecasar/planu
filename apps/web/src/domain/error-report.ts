/**
 * What may leave the device when a handled failure is reported (#647).
 *
 * Only the error class name and a fixed message built from a short tag
 * survive. The original message, stack and `cause` can carry what the person
 * typed (event titles, emails, Firestore paths), so they never travel.
 */
export function toReportableError(error: unknown, context: string): Error {
	const name =
		error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(error.name)
			? error.name
			: "Error";
	const safe = new Error(`handled failure: ${context}`);
	safe.name = name;
	return safe;
}
