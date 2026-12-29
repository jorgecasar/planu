import type { SessionUser } from "../../application/ports/session.js";
import { INBOX_PATH } from "../../domain/inbox-path.js";

/**
 * The application lives under /app, leaving the root for the public landing.
 *
 * The landing is static HTML with no JavaScript of its own, so it cannot share
 * an entry point with the application: anyone who has not signed up would
 * otherwise download Lit, the router and the Firebase SDK to read a page that
 * needs none of them.
 */
export const APP_BASE = "/app";
export const LOGIN_PATH = `${APP_BASE}/login`;
export const HOME_PATH = APP_BASE;
/** Where a share link lands (ADR 0038): open without an account. */
export const SHARE_PATH = `${APP_BASE}/share`;
export const PROFILE_PATH = `${APP_BASE}/profile`;
export const ADMIN_PATH = `${APP_BASE}/admin`;
/** Pending invitations, answered from their own page (GH-804). */
export { INBOX_PATH };
/** Linked from the header menu (ADR 0034). */
export const NOTIFICATIONS_PATH = `${APP_BASE}/settings/notifications`;
/** Not a page of its own: the events are listed at `HOME_PATH`. */
export const EVENTS_PATH = `${APP_BASE}/events`;
/** Creating an event; `?mode=image|text|manual` picks the way. */
export const NEW_EVENT_PATH = `${EVENTS_PATH}/new`;
/** An event's own page (`/app/events/:id`), with all its actions (#805). */
export const eventPath = (id: string): string =>
	`${EVENTS_PATH}/${encodeURIComponent(id)}`;
/** An event's own edit page (`/app/events/:id/edit`). */
export const editEventPath = (id: string): string => `${eventPath(id)}/edit`;

/**
 * Accounts without an email (none exist today; every adapter requires one)
 * have nothing to verify.
 */
export const isVerified = (user: SessionUser): boolean =>
	user.email === null || user.emailVerified;

/**
 * Decides where to redirect to based on the session and the current route.
 * Returns `null` when there is nothing to move.
 *
 * The `undefined` state —still checking— is the one that matters: treating it
 * as "no session" would send an already-authenticated user to the login
 * during the instant it takes Firebase to restore the session.
 *
 * This is a UX layer only, not the enforcement boundary: it runs entirely on
 * the client, so it only decides where an unverified account lands.
 * Enforcement belongs to `isVerified()` in `firestore.rules` (T60), not to
 * this guard (T61); once that lands, this is what keeps the account from
 * staring at screens that would fail on every read.
 */
export function guardRedirect(
	user: SessionUser | null | undefined,
	pathname: string,
): string | null {
	if (user === undefined) return null;

	if (user === null) {
		const open = pathname === LOGIN_PATH || pathname === SHARE_PATH;
		return open ? null : LOGIN_PATH;
	}

	// Without an email they're left alone rather than sent into a redirect
	// loop against a notice that would never resolve.
	const unverified = !isVerified(user);

	// Straight to the profile from the login, not via home: a detour through
	// `/app` would push two history entries — Back bounces off the profile
	// — and start the events view loading for an account that can't use it.
	if (pathname === LOGIN_PATH) return unverified ? PROFILE_PATH : HOME_PATH;
	if (unverified && pathname !== PROFILE_PATH) return PROFILE_PATH;

	return null;
}
