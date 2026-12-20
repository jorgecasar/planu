import { APP_BASE, EVENTS_PATH, HOME_PATH } from "./auth/guard.js";

/**
 * The path the router knows for `pathname`, or `null` when it already is one.
 * The routes are exact (`/app`, `/app/login`), so `/app/` matched none and left
 * only the header: that is where the installed app's icon opens it. Any route
 * with a trailing slash goes to the one without it, and `/app/events` to home.
 */
export function canonicalAppPath(pathname: string): string | null {
	if (pathname !== APP_BASE && !pathname.startsWith(`${APP_BASE}/`))
		return null;
	// A scan from the end, not a regex: simple, and linear however many slashes.
	let end = pathname.length;
	while (end > 0 && pathname[end - 1] === "/") end--;
	const trimmed = pathname.slice(0, end);
	// `/app/events` is not a page: the events are listed at home.
	const canonical = trimmed === EVENTS_PATH ? HOME_PATH : trimmed;
	return canonical === pathname ? null : canonical;
}
