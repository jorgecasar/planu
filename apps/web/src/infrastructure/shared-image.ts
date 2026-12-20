/**
 * The page's side of the Web Share Target: it picks up the image the service
 * worker kept for it (`service-worker.ts`). The image is private: it lives in
 * a cache of its own for seconds, and this module deletes it every time it
 * looks, whether it found one, found it stale, or failed.
 */

import {
	SHARE_CACHE,
	SHARED_AT_HEADER,
	SHARED_KEY,
} from "./service-worker/sw-core.js";

/** An image kept for longer than this was forgotten, not shared just now. */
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

/**
 * The shared image, or `null`. The cache is deleted in every case (`finally`),
 * so a failure never leaves the picture behind. Never throws.
 */
export async function takeSharedImage(
	deps: SharedImageDeps = {},
): Promise<File | null> {
	const storage = "storage" in deps ? deps.storage : globalThis.caches;
	if (!storage) return null;
	try {
		const cache = await storage.open(SHARE_CACHE);
		const hit = await cache.match(SHARED_KEY);
		if (!hit) return null;
		const type = hit.headers.get("Content-Type") ?? "";
		const keptAt = Number(hit.headers.get(SHARED_AT_HEADER));
		const now = (deps.now ?? Date.now)();
		if (
			!type.startsWith("image/") ||
			!Number.isFinite(keptAt) ||
			keptAt <= 0 ||
			now - keptAt > MAX_SHARED_AGE_MS
		) {
			return null;
		}
		const blob = await hit.blob();
		return new File([blob], `shared-image.${EXTENSIONS[type] ?? "img"}`, {
			type,
		});
	} catch {
		return null;
	} finally {
		try {
			await storage.delete(SHARE_CACHE);
		} catch {
			// Nothing else can be done; the session end drops it too.
		}
	}
}
