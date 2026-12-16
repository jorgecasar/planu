/** The longest address SMTP allows (RFC 5321 path limit, minus the brackets). */
const MAX_LENGTH = 254;

/**
 * Whether `value` has the shape of an email address: one `@`, something on
 * each side, and a dot inside the domain with text on both sides of it.
 *
 * Deliberately loose, like the server: the account lookup is the real check.
 * It is plain string work with a length bound, not a regular expression, so a
 * long malformed value cannot make the browser backtrack.
 */
export function looksLikeEmail(value: string): boolean {
	if (value.length === 0 || value.length > MAX_LENGTH) return false;
	if (/\s/u.test(value)) return false;
	const at = value.indexOf("@");
	if (at <= 0 || at !== value.lastIndexOf("@")) return false;
	const domain = value.slice(at + 1);
	const dot = domain.indexOf(".");
	return dot > 0 && domain.lastIndexOf(".") < domain.length - 1;
}
