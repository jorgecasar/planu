/**
 * The page's side of the Web Share Target: it picks up the image or the text
 * the service worker kept for it (`service-worker.ts`). Both are private: they
 * live in a cache of their own for seconds, and this module deletes it every
 * time it looks, whether it found something, found it stale, or failed.
 */

import {
	SHARE_CACHE,
	SHARED_AT_HEADER,
	SHARED_KEY,
	SHARED_TEXT_KEY,
} from "./service-worker/sw-core.js";

/** What was shared: an image, or a text (a link included). */
export type SharedItem = File | string;

/** An image or text kept for longer than this was forgotten, not shared just now. */
export const MAX_SHARED_AGE_MS = 10 * 60 * 1000;

const EXTENSIONS: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"image/heic": "heic",
};

export interface SharedImageDeps {
	storage?: CacheStorage | undefined;
	now?: () => number;
}

/** A kept entry the page may still use: present, dated and not forgotten. */
function fresh(hit: Response | undefined, now: number): hit is Response {
	if (!hit) return false;
	const keptAt = Number(hit.headers.get(SHARED_AT_HEADER));
	return (
		Number.isFinite(keptAt) && keptAt > 0 && now - keptAt <= MAX_SHARED_AGE_MS
	);
}

async function readImage(hit: Response | undefined, now: number) {
	const type = hit?.headers.get("Content-Type") ?? "";
	if (!fresh(hit, now) || !type.startsWith("image/")) return null;
	const blob = await hit.blob();
	return new File([blob], `shared-image.${EXTENSIONS[type] ?? "img"}`, {
		type,
	});
}

async function readText(hit: Response | undefined, now: number) {
	if (!fresh(hit, now)) return null;
	return (await hit.text()).trim() || null;
}

/**
 * Reads what `read` finds in the share cache, then deletes the cache in every
 * case (`finally`), so a failure never leaves anything behind. Never throws.
 */
async function take<T>(
	deps: SharedImageDeps,
	read: (cache: Cache, now: number) => Promise<T | null>,
): Promise<T | null> {
	const storage = "storage" in deps ? deps.storage : globalThis.caches;
	if (!storage) return null;
	try {
		const cache = await storage.open(SHARE_CACHE);
		return await read(cache, (deps.now ?? Date.now)());
	} catch {
		// An unreadable share is treated as none; the app still opens.
		return null;
	} finally {
		try {
			await storage.delete(SHARE_CACHE);
		} catch {
			// Nothing else can be done; the session end drops it too.
		}
	}
}

/** The shared image, or `null`. */
export function takeSharedImage(deps: SharedImageDeps = {}) {
	return take(deps, async (cache, now) =>
		readImage(await cache.match(SHARED_KEY), now),
	);
}

/** The shared text, or `null` (also when it is blank). */
export function takeSharedText(deps: SharedImageDeps = {}) {
	return take(deps, async (cache, now) =>
		readText(await cache.match(SHARED_TEXT_KEY), now),
	);
}

/** Whatever was shared, image or text, or `null`; what `main.ts` reads. */
export function takeShared(
	deps: SharedImageDeps = {},
): Promise<SharedItem | null> {
	return take<SharedItem>(
		deps,
		async (cache, now) =>
			(await readImage(await cache.match(SHARED_KEY), now)) ??
			readText(await cache.match(SHARED_TEXT_KEY), now),
	);
}
