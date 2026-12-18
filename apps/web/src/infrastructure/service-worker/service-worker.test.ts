import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWorker, type WorkerScope } from "./service-worker.js";
import { SHELL_CACHE_PREFIX, SHELL_URL } from "./sw-core.js";

const ORIGIN = "https://planu.test";
const PRECACHE = [
	SHELL_URL,
	"/assets/app-abc12345.js",
	"/fonts/nunito-latin.woff2",
];
const CACHE = `${SHELL_CACHE_PREFIX}current`;

type Listener = (event: never) => void;

/** A worker scope with the real Cache API and a fetch the test controls. */
function fakeScope(fetchImpl: (request: Request) => Promise<Response>) {
	const listeners = new Map<string, Listener>();
	const skipWaiting = vi.fn(async () => {});
	const claim = vi.fn(async () => {});
	const fetchSpy = vi.fn(fetchImpl);
	const scope: WorkerScope = {
		addEventListener: (type: string, listener: Listener) => {
			listeners.set(type, listener);
		},
		skipWaiting,
		clients: { claim },
		caches,
		fetch: (request) => fetchSpy(request),
		location: { origin: ORIGIN },
	};
	return { scope, listeners, skipWaiting, claim, fetchSpy };
}

const online = async (request: Request) =>
	new Response(`network:${new URL(request.url).pathname}`);
const offline = async () => {
	throw new TypeError("Failed to fetch");
};

function lifecycleEvent() {
	const pending: Promise<unknown>[] = [];
	return {
		event: {
			waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
		},
		settled: () => Promise.all(pending),
	};
}

function fetchEvent(
	url: string,
	init: { method?: string; mode?: RequestMode } = {},
) {
	// `mode: "navigate"` cannot be set on a constructed Request: a stand-in with
	// what the worker reads.
	const request = {
		url,
		method: init.method ?? "GET",
		mode: init.mode ?? "no-cors",
	} as unknown as Request;
	let response: Promise<Response> | undefined;
	return {
		event: {
			request,
			respondWith: (promise: Promise<Response>) => {
				response = promise;
			},
		},
		response: () => response,
	};
}

async function install(scope: ReturnType<typeof fakeScope>) {
	const { event, settled } = lifecycleEvent();
	scope.listeners.get("install")?.(event as never);
	await settled();
}

beforeEach(async () => {
	for (const name of await caches.keys()) await caches.delete(name);
});
afterEach(async () => {
	for (const name of await caches.keys()) await caches.delete(name);
});

test("install puts every precached file in its own cache and does not skip waiting", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });

	await install(world);

	const cache = await caches.open(CACHE);
	const paths = (await cache.keys()).map(
		(request) => new URL(request.url).pathname,
	);
	expect(paths.sort()).toEqual([...PRECACHE].sort());
	// A new version waits until the person agrees: no surprise code swap.
	expect(world.skipWaiting).not.toHaveBeenCalled();
});

test("install fails when a file cannot be fetched, so a half-filled cache never activates", async () => {
	const world = fakeScope(offline);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, settled } = lifecycleEvent();
	world.listeners.get("install")?.(event as never);

	await expect(settled()).rejects.toThrow();
});

test("activate deletes older shell caches only, keeps the rest and takes control", async () => {
	await caches.open(`${SHELL_CACHE_PREFIX}old`);
	await caches.open(CACHE);
	await caches.open("firebase-heartbeat-store");
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });

	const { event, settled } = lifecycleEvent();
	world.listeners.get("activate")?.(event as never);
	await settled();

	expect((await caches.keys()).sort()).toEqual(
		[CACHE, "firebase-heartbeat-store"].sort(),
	);
	expect(world.claim).toHaveBeenCalledOnce();
});

test("SKIP_WAITING activates the waiting version; any other message does nothing", () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const message = world.listeners.get("message");

	message?.({ data: { type: "OTHER" } } as never);
	message?.({ data: null } as never);
	expect(world.skipWaiting).not.toHaveBeenCalled();

	message?.({ data: { type: "SKIP_WAITING" } } as never);
	expect(world.skipWaiting).toHaveBeenCalledOnce();
});

test("a precached file comes from the cache without touching the network", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	await install(world);
	world.fetchSpy.mockClear();

	const { event, response } = fetchEvent(`${ORIGIN}/assets/app-abc12345.js`);
	world.listeners.get("fetch")?.(event as never);

	expect(await (await response())?.text()).toBe(
		"network:/assets/app-abc12345.js",
	);
	expect(world.fetchSpy).not.toHaveBeenCalled();
});

test("a page of the app goes to the network first when there is a connection", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	await install(world);
	world.fetchSpy.mockClear();

	const { event, response } = fetchEvent(`${ORIGIN}/app/profile`, {
		mode: "navigate",
	});
	world.listeners.get("fetch")?.(event as never);

	expect(await (await response())?.text()).toBe("network:/app/profile");
	expect(world.fetchSpy).toHaveBeenCalledOnce();
});

test("without a connection a page of the app is answered with the cached shell", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	await install(world);
	world.fetchSpy.mockImplementation(offline);

	const { event, response } = fetchEvent(`${ORIGIN}/app/profile`, {
		mode: "navigate",
	});
	world.listeners.get("fetch")?.(event as never);

	expect(await (await response())?.text()).toBe(`network:${SHELL_URL}`);
});

test("it never stores a response it fetched: the cache only holds what install put", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	await install(world);

	const { event, response } = fetchEvent(`${ORIGIN}/app/events`, {
		mode: "navigate",
	});
	world.listeners.get("fetch")?.(event as never);
	await response();

	const cache = await caches.open(CACHE);
	expect(await cache.keys()).toHaveLength(PRECACHE.length);
});

test("requests that are not the worker's are not answered by it", () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const fetchListener = world.listeners.get("fetch");

	for (const [url, init] of [
		["https://firestore.googleapis.com/v1/projects/planu-app", {}],
		[`${ORIGIN}/__/auth/handler`, { mode: "navigate" as const }],
		[`${ORIGIN}/assets/landing/hero-en.webp`, {}],
		[`${ORIGIN}/app/profile`, { method: "POST", mode: "navigate" as const }],
	] as const) {
		const { event, response } = fetchEvent(url, init);
		fetchListener?.(event as never);
		expect(response(), url).toBeUndefined();
	}
});
