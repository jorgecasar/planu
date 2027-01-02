// Copy of apps/web/src/domain/username.ts: Functions cannot import from the web app.
// username.test.ts keeps both copies in step.
const MIN_LENGTH = 3;
const MAX_LENGTH = 30;

const RESERVED_NAMES: ReadonlySet<string> = new Set([
	"admin",
	"api",
	"app",
	"help",
	"login",
	"planu",
	"settings",
	"support",
]);

export type UsernameRejectionReason =
	| "too-short"
	| "too-long"
	| "invalid-characters"
	| "leading-separator"
	| "trailing-separator"
	| "consecutive-separators"
	| "reserved-name";

export type UsernameResult =
	| { ok: true; username: string }
	| { ok: false; reason: UsernameRejectionReason };

const findShapeProblem = (
	value: string,
): UsernameRejectionReason | undefined => {
	if (value.length < MIN_LENGTH) return "too-short";
	if (value.length > MAX_LENGTH) return "too-long";
	// Checked before lowercasing: some non-ASCII letters (Kelvin sign) lowercase into ASCII.
	if (!/^[a-z0-9._]+$/i.test(value)) return "invalid-characters";
	if (/^[._]/.test(value)) return "leading-separator";
	if (/[._]$/.test(value)) return "trailing-separator";
	if (/[._]{2}/.test(value)) return "consecutive-separators";
	return undefined;
};

/** Validates a username and returns its canonical lowercase form, or why it was rejected. */
export const validateUsername = (value: string): UsernameResult => {
	const shapeProblem = findShapeProblem(value);
	if (shapeProblem) return { ok: false, reason: shapeProblem };

	const username = value.toLowerCase();
	if (RESERVED_NAMES.has(username))
		return { ok: false, reason: "reserved-name" };

	return { ok: true, username };
};
