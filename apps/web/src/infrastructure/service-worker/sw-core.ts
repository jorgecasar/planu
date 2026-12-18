/**
 * What the service worker decides, as plain functions (ADR 0030). No `self`, no
 * `caches`: `service-worker.ts` wires them to the real worker, and the tests
 * call them directly.
 */

/** The page every route under /app is served from; see `firebase.json` rewrites. */
export const SHELL_URL = "/app.html";

/** Caches this worker owns. Anything else in the origin is not its to delete. */
export const SHELL_CACHE_PREFIX = "planu-shell-";

export type Route =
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
	/** `self.location.origin`. */
	origin: string;
	/** Paths put in the cache at install, shell included. */
	precached: ReadonlySet<string>;
}

/**
 * Only same-origin GET requests are ever taken. Everything else (Firebase,
 * Functions, App Check, Sentry, Google) goes straight to the network, so a
 * response of data is never stored by the worker.
 */
export function routeFor(input: RouteInput): Route {
	if (input.method !== "GET") return "ignore";
	const url = new URL(input.url);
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
