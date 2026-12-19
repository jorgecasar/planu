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
 * Only same-origin GET requests are taken, plus the event covers an `<img>`
 * asks for. Everything else (Firebase, Functions, App Check, Sentry, Google)
 * goes straight to the network, so a response of data is never stored.
 */
export function routeFor(input: RouteInput): Route {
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
