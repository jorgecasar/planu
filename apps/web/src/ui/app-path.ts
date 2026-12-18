import { APP_BASE } from "./auth/guard.js";

/**
 * The path the router knows for `pathname`, or `null` when it already is one.
 * The routes are exact (`/app`, `/app/login`), so `/app/` matched none and left
 * only the header: that is where the installed app's icon opens it.
 */
export function canonicalAppPath(pathname: string): string | null {
	if (pathname !== APP_BASE && !pathname.startsWith(`${APP_BASE}/`))
		return null;
	// A scan from the end, not a regex: simple, and linear however many slashes.
	let end = pathname.length;
	while (end > 0 && pathname[end - 1] === "/") end--;
	return end === pathname.length ? null : pathname.slice(0, end);
}
