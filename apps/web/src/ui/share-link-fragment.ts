import { APP_BASE } from "./auth/guard.js";

const SHARE_LINK_PATH = `${APP_BASE}/share`;
// Same cap the server enforces when a link is redeemed.
const MAX_TOKEN_LENGTH = 128;

export type ShareLink = { eventId: string; token: string };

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
	if (location.pathname !== SHARE_LINK_PATH) return null;
	const params = new URLSearchParams(location.hash.slice(1));
	if (!params.has("token")) return null;
	history.replaceState(null, "", `${location.pathname}${location.search}`);
	return toShareLink(params);
}
