import type { SessionUser } from "./ports/session.js";

/**
 * Whether the session's ID token carries the `admin` claim. Only decides what
 * the UI shows: the server checks the claim again on every admin call
 * (ADR 0025). Any failure reading the token counts as "not an admin".
 */
export async function hasAdminClaim(
	user: SessionUser | null | undefined,
): Promise<boolean> {
	if (!user?.getIdTokenResult) return false;
	try {
		const { claims } = await user.getIdTokenResult();
		return claims["admin"] === true;
	} catch {
		// An unreadable token hides the admin UI: fail closed.
		return false;
	}
}
