import { createHash } from "node:crypto";
import { SHELL_CACHE_PREFIX } from "./src/infrastructure/service-worker/sw-core.js";

/**
 * What the build puts in the service worker (ADR 0030). Node only: the vite
 * plugin runs it after the bundle is written, and the browser never imports it.
 */

/** Files of `dist/` (paths relative to it, with `/`) that make up the shell. */
export function precachePaths(files: readonly string[]): string[] {
	const wanted = files.filter(
		(file) =>
			file === "app.html" ||
			file === "favicon.svg" ||
			file === "logo.svg" ||
			file === "manifest.webmanifest" ||
			file === "theme.js" ||
			// Scripts and styles of the bundle. Hidden source maps are not served, and
			// the landing's images live in `assets/landing/`.
			/^assets\/[^/]+\.(?:js|css)$/.test(file) ||
			/^fonts\/[^/]+\.woff2$/.test(file) ||
			/^icons\/[^/]+\.png$/.test(file),
	);
	return wanted
		.map((file) => `/${file}`)
		.sort((a, b) => a.localeCompare(b, "en"));
}

/** One cache per build, named after a digest of the shell it holds. */
export function cacheNameFor(digest: string): string {
	return `${SHELL_CACHE_PREFIX}${createHash("sha256").update(digest).digest("hex").slice(0, 12)}`;
}
