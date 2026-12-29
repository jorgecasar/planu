const SHARE_PATH = "/app/share";
const MAX_TOKEN_LENGTH = 128;

export type ShareLink = { eventId: string; token: string };

function toShareLink(params: URLSearchParams): ShareLink | null {
	const eventId = params.get("event") ?? "";
	const token = params.get("token") ?? "";
	if (!eventId || eventId.includes("/")) return null;
	if (!token || token.length > MAX_TOKEN_LENGTH) return null;
	return { eventId, token };
}

// The token travels in the fragment so it never reaches a server. It is a
// credential: drop it from the address as soon as it is read, valid or not.
export function consumeShareLink(
	location: Pick<Location, "pathname" | "search" | "hash">,
	history: Pick<History, "replaceState">,
): ShareLink | null {
	if (location.pathname !== SHARE_PATH) return null;
	const params = new URLSearchParams(location.hash.slice(1));
	if (!params.has("token")) return null;
	history.replaceState(null, "", location.pathname + location.search);
	return toShareLink(params);
}
