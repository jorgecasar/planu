import type { SessionPort } from "../../application/ports/session.js";
import { signOut } from "../../application/sign-out.js";
import { dropShareLink } from "../share-link-fragment.js";

/**
 * Where the public landing lives for a language: the source language at the
 * root, the others under their code (`/es/`). Anything the landing does not
 * have falls back to the root.
 */
export function landingPathFor(locale: string | undefined): string {
	return locale === "es" ? "/es/" : "/";
}

/**
 * Ends the session and leaves for the landing of the person's language.
 *
 * A full page load, not a route change: the landing is static HTML outside the
 * application. Signing out used to leave the route in place, and the guard then
 * sent the signed-out visitor to the login, which is not where someone who just
 * chose to leave wants to be. It does not leave if signing out failed.
 */
export async function signOutToLanding(
	session: SessionPort,
	locale: string | undefined,
	go: (url: string) => void = (url) => window.location.assign(url),
): Promise<void> {
	await signOut(session);
	dropShareLink();
	go(landingPathFor(locale));
}
