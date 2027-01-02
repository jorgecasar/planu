/** Where a share link lands (ADR 0038): open without an account. */
export const SHARE_PATH = "/app/share";

/**
 * The address to hand out for an event's share link. Both values travel in the
 * fragment, which the browser never sends to a server.
 */
export function buildShareUrl(
	origin: string,
	eventId: string,
	token: string,
): string {
	const url = new URL(SHARE_PATH, origin);
	url.hash = new URLSearchParams({ event: eventId, token }).toString();
	return url.href;
}
