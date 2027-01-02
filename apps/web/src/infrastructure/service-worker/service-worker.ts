import { handlePush, type PushScope } from "./push.js";
import {
	COVER_CACHE,
	isSharedImage,
	isShellCache,
	MAX_COVERS,
	routeFor,
	SHARE_CACHE,
	SHARED_AT_HEADER,
	SHARED_IMAGE_REDIRECT_PATH,
	SHARED_KEY,
	SHARED_TEXT_KEY,
	SHARED_TEXT_REDIRECT_PATH,
	SHELL_URL,
	sharedText,
} from "./sw-core.js";

/**
 * The service worker of the installable app (ADR 0030), without touching
 * `self`: `createWorker` receives the scope, so a test can hand it the real
 * Cache API and a `fetch` it controls. `sw-entry.ts` is the only file that
 * passes the real `self`.
 *
 * Kept: the shell (the files `precache` lists, put in at install) and a bounded
 * set of event covers. Data is never stored here; it lives in Firestore's own
 * local copy.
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
	// The real worker scope has both; only push events reach the extra members.
	handlePush(scope as WorkerScope & PushScope);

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
			destination: request.destination,
			origin: scope.location.origin,
			precached,
		});
		if (route === "ignore") return;

		if (route === "share-target") {
			event.respondWith(shareTarget(request));
			return;
		}
		if (route === "cover") {
			event.respondWith(cover(request));
			return;
		}
		event.respondWith(
			route === "cache-first" ? fromCache(request) : appShell(request),
		);
	});

	/**
	 * An image or a text shared to the app. It goes into a cache of its own,
	 * one entry, and nowhere else: this never reaches the network. The answer
	 * is always a redirect to the app, so a failed or unusable share still
	 * opens it; only one that kept something lands on "New event" with the
	 * flag the page looks for. An image wins over the text shared with it.
	 */
	async function shareTarget(request: Request): Promise<Response> {
		const origin = scope.location.origin;
		const app = Response.redirect(`${origin}/app`, 303);
		try {
			const form = await request.formData();
			const image = form.get("image");
			const text = isSharedImage(image)
				? ""
				: sharedText(["title", "text", "url"].map((name) => form.get(name)));
			if (!isSharedImage(image) && text === "") return app;
			const cache = await scope.caches.open(SHARE_CACHE);
			for (const key of await cache.keys()) await cache.delete(key);
			const at = { [SHARED_AT_HEADER]: String(Date.now()) };
			if (isSharedImage(image)) {
				await cache.put(
					SHARED_KEY,
					new Response(image, {
						headers: { "Content-Type": image.type, ...at },
					}),
				);
				return Response.redirect(`${origin}${SHARED_IMAGE_REDIRECT_PATH}`, 303);
			}
			await cache.put(
				SHARED_TEXT_KEY,
				new Response(text, {
					headers: { "Content-Type": "text/plain;charset=utf-8", ...at },
				}),
			);
			return Response.redirect(`${origin}${SHARED_TEXT_REDIRECT_PATH}`, 303);
		} catch {
			return app;
		}
	}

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

	/**
	 * A cover URL carries its own token and changes with every upload, so a kept
	 * copy never goes stale. Only a readable answer is kept: CORS, status 200 and
	 * an image. An `<img>` makes a no-cors request whose answer is opaque, and an
	 * opaque answer can be neither checked nor trusted, so the worker asks again
	 * with CORS and no credentials. If that fails the plain request still goes
	 * through (the image shows) but nothing is kept.
	 */
	async function cover(request: Request): Promise<Response> {
		const cache = await scope.caches.open(COVER_CACHE);
		const hit = await cache.match(request.url);
		if (hit) return hit;
		try {
			const response = await scope.fetch(
				new Request(request.url, { mode: "cors", credentials: "omit" }),
			);
			if (isKeepable(response)) {
				try {
					await cache.put(request.url, response.clone());
					await trim(cache);
				} catch {
					// Quota or a closed cache: the image still shows, just not kept.
				}
			}
			return response;
		} catch {
			return scope.fetch(request);
		}
	}

	function isKeepable(response: Response): boolean {
		return (
			response.type === "cors" &&
			response.status === 200 &&
			(response.headers.get("content-type") ?? "").startsWith("image/")
		);
	}

	/** `keys()` lists in insertion order, so the first ones are the oldest. */
	async function trim(cache: Cache): Promise<void> {
		const keys = await cache.keys();
		for (const key of keys.slice(0, Math.max(0, keys.length - MAX_COVERS))) {
			await cache.delete(key);
		}
	}
}
