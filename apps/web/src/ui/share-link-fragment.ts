import { SHARE_PATH } from "./auth/guard.js";

// Same cap the server enforces when a link is redeemed.
const MAX_TOKEN_LENGTH = 128;

export type ShareLink = { eventId: string; token: string };

/** A loop, not `/\/+$/`, which backtracks super-linearly. */
const trimTrailingSlashes = (path: string): string => {
	let end = path.length;
	while (end > 0 && path[end - 1] === "/") end -= 1;
	return path.slice(0, end);
};

const toShareLink = (params: URLSearchParams): ShareLink | null => {
	const eventId = params.get("event") ?? "";
	const token = params.get("token") ?? "";
	if (!eventId || eventId.includes("/")) return null;
	if (!token || token.length > MAX_TOKEN_LENGTH) return null;
	return { eventId, token };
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
	return toShareLink(params);
}

// In memory only, and on the global: the entry and the page must share it even
// when the bundler or dev server gives them separate copies of this module.
const CAPTURED = Symbol.for("planu.share-link");
const slot = globalThis as { [CAPTURED]?: ShareLink | null };

/** Consumes the link and keeps it for the page to take. */
export function captureShareLink(
	location: Pick<Location, "pathname" | "search" | "hash">,
	history: Pick<History, "replaceState">,
): ShareLink | null {
	slot[CAPTURED] =
		consumeShareLink(location, history) ?? slot[CAPTURED] ?? null;
	return slot[CAPTURED];
}

/** Hands the captured link over, once. */
export function takeShareLink(): ShareLink | null {
	const link = slot[CAPTURED] ?? null;
	slot[CAPTURED] = null;
	return link;
}

const HELD = Symbol.for("planu.share-link-held");
const held = globalThis as { [HELD]?: ShareLink | null };

/** Keeps a previewed link, in memory, until there is an account to redeem it. */
export function holdShareLink(link: ShareLink): void {
	held[HELD] = link;
}

/** The link still to be redeemed, once: a newly captured one wins. */
export function takeLinkToRedeem(): ShareLink | null {
	const link = takeShareLink() ?? held[HELD] ?? null;
	held[HELD] = null;
	return link;
}
