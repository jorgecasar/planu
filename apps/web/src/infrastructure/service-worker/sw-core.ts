/**
 * What the service worker decides, as plain functions (ADR 0030). No `self`, no
 * `caches`: `service-worker.ts` wires them to the real worker, and the tests
 * call them directly.
 */

/** The page every route under /app is served from; see `firebase.json` rewrites. */
export const SHELL_URL = "/app.html";

/** Caches this worker owns. Anything else in the origin is not its to delete. */
export const SHELL_CACHE_PREFIX = "planu-shell-";

/**
 * The cache of event covers (ADR 0030, amended by HU-737). Its name does not
 * start with `SHELL_CACHE_PREFIX`: a deploy must not empty it. It is dropped when
 * the session ends (`local-cache.ts`).
 */
export const COVER_CACHE = "planu-covers-v1";

/**
 * Where an image or a text shared to the app waits for a few seconds (Web
 * Share Target). Its name does not start with `SHELL_CACHE_PREFIX`: a deploy
 * must not empty it under a share in flight. It holds one entry at most (an
 * image or a text, never both), is emptied by the page the moment it reads it,
 * and is dropped when the session ends (`local-cache.ts`).
 */
export const SHARE_CACHE = "planu-share-v1";

/** The `share_target.action` of the manifest: inside the scope `/app`. */
export const SHARE_PATH = "/app/share-target";

/** The query parameter that tells the page something shared is waiting. */
export const SHARED_PARAM = "shared";

/**
 * Where the page lands after a share that kept an image or a text: "New
 * event" in the matching mode. The flag is what makes `main.ts` read it. A
 * worker older than #764 sent `/app?shared=1`; the page still takes that one.
 */
export const SHARED_IMAGE_REDIRECT_PATH = `/app/events/new?mode=image&${SHARED_PARAM}=1`;
export const SHARED_TEXT_REDIRECT_PATH = `/app/events/new?mode=text&${SHARED_PARAM}=1`;

/** The key of a shared image in the share cache. */
export const SHARED_KEY = "/app/share-target/image";

/** The key of a shared text (or link) in the share cache. */
export const SHARED_TEXT_KEY = "/app/share-target/text";

/** When the image or text was kept (ms since epoch), so a forgotten one is ignored. */
export const SHARED_AT_HEADER = "X-Planu-Shared-At";

/** A bigger image is not kept: the AI shrinks it anyway. */
export const MAX_SHARED_BYTES = 10 * 1024 * 1024;

/**
 * A longer text is cut. Above the generator's own limit on purpose: that one
 * shows the excess and lets the person trim it, rather than cutting silently;
 * this only stops an unbounded paste from being stored.
 */
export const MAX_SHARED_TEXT_LENGTH = 5000;

/** Whether `value` is an image the app can take: `image/*`, not empty, not huge. */
export function isSharedImage(value: unknown): value is File {
	return (
		typeof File !== "undefined" &&
		value instanceof File &&
		value.type.startsWith("image/") &&
		value.size > 0 &&
		value.size <= MAX_SHARED_BYTES
	);
}

/**
 * The text of a share: its `title`, `text` and `url` fields, trimmed, the empty
 * ones and the ones already said (a link the text carries) left out, one per
 * line and capped. `""` when there is nothing to keep.
 */
export function sharedText(fields: readonly unknown[]): string {
	let joined = "";
	for (const field of fields) {
		const part = typeof field === "string" ? field.trim() : "";
		if (part === "" || joined.includes(part)) continue;
		joined = joined ? `${joined}\n${part}` : part;
	}
	return joined.slice(0, MAX_SHARED_TEXT_LENGTH);
}

/** At most this many covers are kept; the oldest go first. */
export const MAX_COVERS = 60;

/** Where Firebase Storage serves download URLs from. */
const STORAGE_HOST = "firebasestorage.googleapis.com";

/** Only objects under `events/` (see `storage.rules`), as `/o/events%2F...`. */
const COVER_PATH = /^\/v0\/b\/[^/]+\/o\/events(?:%2F|\/)/i;

/** A download URL of an event cover in Firebase Storage, over HTTPS. */
export function isCoverUrl(url: URL): boolean {
	return (
		url.protocol === "https:" &&
		url.hostname === STORAGE_HOST &&
		COVER_PATH.test(url.pathname)
	);
}

export type Route =
	/** An image shared to the app: kept for the page, then redirected to it. */
	| "share-target"
	/** An event cover: the kept copy first, the network (and keep it) if missing. */
	| "cover"
	/** A precached file: the cache first, the network only if it is missing. */
	| "cache-first"
	/** A page of the app: the network first, the cached shell when offline. */
	| "app-shell"
	/** Not the worker's business: the browser handles it as if it were absent. */
	| "ignore";

export interface RouteInput {
	method: string;
	url: string;
	/** `Request.mode`: "navigate" for a page load. */
	mode: string;
	/** `Request.destination`: "image" for an `<img>`. */
	destination: string;
	/** `self.location.origin`. */
	origin: string;
	/** Paths put in the cache at install, shell included. */
	precached: ReadonlySet<string>;
}

/**
 * Only same-origin GET requests (and the POST of the share target) are taken, plus the event covers an `<img>`
 * asks for. Everything else (Firebase, Functions, App Check, Sentry, Google)
 * goes straight to the network, so a response of data is never stored.
 */
export function routeFor(input: RouteInput): Route {
	if (input.method === "POST") {
		const target = new URL(input.url);
		return target.origin === input.origin && target.pathname === SHARE_PATH
			? "share-target"
			: "ignore";
	}
	if (input.method !== "GET") return "ignore";
	const url = new URL(input.url);
	if (input.destination === "image" && isCoverUrl(url)) return "cover";
	if (url.origin !== input.origin) return "ignore";
	// Firebase Auth's own pages (`/__/auth/handler`, `/__/firebase/init.json`).
	if (url.pathname.startsWith("/__/")) return "ignore";
	if (
		input.mode === "navigate" &&
		(url.pathname === "/app" || url.pathname.startsWith("/app/"))
	) {
		return "app-shell";
	}
	return input.precached.has(url.pathname) ? "cache-first" : "ignore";
}

export function isShellCache(name: string): boolean {
	return name.startsWith(SHELL_CACHE_PREFIX);
}
