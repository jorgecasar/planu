import { isShellCache, routeFor, SHELL_URL } from "./sw-core.js";

/**
 * The service worker of the installable app (ADR 0030), without touching
 * `self`: `createWorker` receives the scope, so a test can hand it the real
 * Cache API and a `fetch` it controls. `sw-entry.ts` is the only file that
 * passes the real `self`.
 *
 * Only the shell is kept: the files `precache` lists, put in at install. Data is
 * never stored here; it lives in Firestore's own local copy.
 */

/** The slice of `ServiceWorkerGlobalScope` this uses. */
export interface WorkerScope {
	addEventListener(type: string, listener: (event: never) => void): void;
	skipWaiting(): Promise<void>;
	clients: { claim(): Promise<void> };
	caches: CacheStorage;
	fetch(request: Request): Promise<Response>;
	location: { origin: string };
}

export interface WorkerConfig {
	/** Paths put in the cache at install; the first request to need one finds it. */
	precache: readonly string[];
	/** Unique per build, so a new deploy never mixes with the previous files. */
	cacheName: string;
}

interface LifecycleEvent {
	waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike {
	request: Request;
	respondWith(response: Promise<Response>): void;
}
interface MessageEventLike {
	data?: { type?: string } | null;
}

export function createWorker(scope: WorkerScope, config: WorkerConfig): void {
	const precached: ReadonlySet<string> = new Set(config.precache);

	scope.addEventListener("install", (event: LifecycleEvent) => {
		// No `skipWaiting` here: a new version waits for the person to accept it
		// (the page sends SKIP_WAITING), so the code never changes under a form.
		event.waitUntil(
			(async () => {
				const cache = await scope.caches.open(config.cacheName);
				await Promise.all(
					config.precache.map(async (path) => {
						// `reload` skips the HTTP cache: the build's files, not an old copy.
						const response = await scope.fetch(
							new Request(path, { cache: "reload" }),
						);
						// A half-filled cache must not activate: reject and retry later.
						if (!response.ok) {
							throw new Error(`Could not precache ${path}: ${response.status}`);
						}
						await cache.put(path, response);
					}),
				);
			})(),
		);
	});

	scope.addEventListener("activate", (event: LifecycleEvent) => {
		event.waitUntil(
			(async () => {
				for (const name of await scope.caches.keys()) {
					if (isShellCache(name) && name !== config.cacheName) {
						await scope.caches.delete(name);
					}
				}
				// The first visit is controlled right away, without a reload.
				await scope.clients.claim();
			})(),
		);
	});

	scope.addEventListener("message", (event: MessageEventLike) => {
		if (event.data?.type === "SKIP_WAITING") void scope.skipWaiting();
	});

	scope.addEventListener("fetch", (event: FetchEventLike) => {
		const { request } = event;
		const route = routeFor({
			method: request.method,
			url: request.url,
			mode: request.mode,
			origin: scope.location.origin,
			precached,
		});
		if (route === "ignore") return;

		event.respondWith(
			route === "cache-first" ? fromCache(request) : appShell(request),
		);
	});

	/** The cache keys are paths, so a `?v=` or the origin never makes a miss. */
	async function lookup(path: string): Promise<Response | undefined> {
		const cache = await scope.caches.open(config.cacheName);
		return cache.match(path);
	}

	async function fromCache(request: Request): Promise<Response> {
		const hit = await lookup(new URL(request.url).pathname);
		return hit ?? scope.fetch(request);
	}

	async function appShell(request: Request): Promise<Response> {
		try {
			return await scope.fetch(request);
		} catch (cause) {
			// Offline: the shell starts the app, and Firestore's own copy fills it.
			const shell = await lookup(SHELL_URL);
			if (shell) return shell;
			throw cause;
		}
	}
}
