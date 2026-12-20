/**
 * Where the image or text shared to the app waits, in memory, between the start of the
 * page (`main.ts`, which reads it from the service worker's cache) and the
 * view that opens "New event" with it. A promise, not a value: the view may
 * connect before the read ends, and a sign-in may come between the two.
 *
 * Kept only in memory and handed out once, so a picture never outlives the
 * moment it is used, and a view that connects later finds nothing.
 */

/**
 * The query parameter the service worker's redirect carries when it kept an
 * image or a text. The same text as `SHARED_PARAM` in `sw-core.ts`, which `ui/` may not
 * import; `arch/pwa-manifest.test.ts` checks they agree.
 */
export const SHARED_PARAM = "shared";

/** An image, or a text (a link included). */
type Shared = File | string;

let pending: Promise<Shared | null> | undefined;

/** `main.ts` announces that what was shared is being read. */
export function expectSharedImage(item: Promise<Shared | null>): void {
	pending = item;
}

/**
 * What was shared, once. `undefined` (synchronously) when nothing was
 * announced, so a page can tell at once whether to wait for it.
 */
export function claimShared(): Promise<Shared | null> | undefined {
	const taken = pending;
	pending = undefined;
	return taken?.catch(() => null);
}

/** The shared image, once; `null` when none was shared or it was already taken. */
export async function claimSharedImage(): Promise<File | null> {
	const item = await claimShared();
	return item instanceof File ? item : null;
}

/**
 * Whether the address says something was shared, and removes the flag from it
 * (`replaceState`, so Back does not return to it and a reload does not look
 * for a picture that is gone). The rest of the address stays.
 */
export function consumeSharedParam(
	location: Pick<Location, "pathname" | "search" | "hash">,
	history: Pick<History, "replaceState">,
): boolean {
	const params = new URLSearchParams(location.search);
	if (params.get(SHARED_PARAM) !== "1") return false;
	params.delete(SHARED_PARAM);
	const rest = params.toString();
	history.replaceState(
		null,
		"",
		`${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`,
	);
	return true;
}
