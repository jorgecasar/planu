import { SHARE_PATH } from "./auth/guard.js";
import {
	dropPendingShareLink,
	readPendingShareLink,
	type ShareLink,
	savePendingShareLink,
	toShareLink,
} from "./pending-share-link.js";

export type { ShareLink };

/** A loop, not `/\/+$/`, which backtracks super-linearly. */
const trimTrailingSlashes = (path: string): string => {
	let end = path.length;
	while (end > 0 && path[end - 1] === "/") end -= 1;
	return path.slice(0, end);
};

/**
 * Reads the share link from the fragment of `/app/share`. A fragment carrying
 * a token is removed from the address, even when the link is malformed, so the
 * token does not linger in the address bar or in the history entry.
 */
export function consumeShareLink(
	location: Pick<Location, "pathname" | "search" | "hash">,
	history: Pick<History, "replaceState">,
): ShareLink | null {
	// The shell drops a trailing slash later, keeping the fragment.
	if (trimTrailingSlashes(location.pathname) !== SHARE_PATH) return null;
	const params = new URLSearchParams(location.hash.slice(1));
	if (!params.has("token")) return null;
	history.replaceState(null, "", `${location.pathname}${location.search}`);
	return toShareLink(params.get("event"), params.get("token"));
}

// On the global: the entry and the page must share it even when the bundler or
// dev server gives them separate copies of this module.
const CAPTURED = Symbol.for("planu.share-link");
const slot = globalThis as { [CAPTURED]?: ShareLink | null };

/** Consumes the link and keeps it for the page to take. */
export function captureShareLink(
	location: Pick<Location, "pathname" | "search" | "hash">,
	history: Pick<History, "replaceState">,
): ShareLink | null {
	const link = consumeShareLink(location, history);
	if (link) {
		slot[CAPTURED] = link;
		savePendingShareLink(link);
	} else {
		// Every load comes through here: an expired link is deleted now.
		readPendingShareLink();
	}
	return slot[CAPTURED] ?? null;
}

/** Hands the captured link over, once. */
export function takeShareLink(): ShareLink | null {
	const link = slot[CAPTURED] ?? null;
	slot[CAPTURED] = null;
	return link;
}

/** Keeps a previewed link until there is an account to redeem it. */
export function holdShareLink(link: ShareLink, uid?: string): void {
	savePendingShareLink(link, uid);
}

/** The link still to be redeemed, once across tabs and reloads. */
export function takeLinkToRedeem(): ShareLink | null {
	takeShareLink();
	const link = readPendingShareLink();
	dropPendingShareLink();
	return link;
}

/** Forgets the link: the session it was meant for has ended. */
export function dropShareLink(): void {
	takeShareLink();
	dropPendingShareLink();
}
