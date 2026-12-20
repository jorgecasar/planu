import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWorker, type WorkerScope } from "./service-worker.js";
import {
	COVER_CACHE,
	MAX_COVERS,
	MAX_SHARED_BYTES,
	SHARE_CACHE,
	SHARE_PATH,
	SHARED_AT_HEADER,
	SHARED_KEY,
	SHARED_TEXT_KEY,
	SHELL_CACHE_PREFIX,
	SHELL_URL,
} from "./sw-core.js";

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
	init: {
		method?: string;
		mode?: RequestMode;
		destination?: string;
		formData?: () => Promise<FormData>;
	} = {},
) {
	// `mode: "navigate"` cannot be set on a constructed Request: a stand-in with
	// what the worker reads.
	const request = {
		url,
		method: init.method ?? "GET",
		mode: init.mode ?? "no-cors",
		destination: init.destination ?? "",
		formData: init.formData,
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

const COVER_URL = (n: number | string = 1) =>
	`https://firebasestorage.googleapis.com/v0/b/b/o/events%2Fuid1%2F${n}.jpg?alt=media&token=t${n}`;

function image(
	type = "image/jpeg",
	init: ResponseInit = {},
	kind: ResponseType = "cors",
) {
	const response = new Response("bytes", {
		...init,
		headers: { "content-type": type },
	});
	// A constructed Response is "default"; the network gives "cors" here.
	Object.defineProperty(response, "type", { value: kind });
	return response;
}

function coverEvent(url: string) {
	return fetchEvent(url, { destination: "image" });
}

async function coverKeys() {
	return (await (await caches.open(COVER_CACHE)).keys()).map((r) => r.url);
}

afterEach(async () => {
	await caches.delete(COVER_CACHE);
});

test("a cover is fetched with CORS and no credentials, kept, and served again offline", async () => {
	const world = fakeScope(async () => image());
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });

	const first = coverEvent(COVER_URL());
	world.listeners.get("fetch")?.(first.event as never);
	expect(await (await first.response())?.text()).toBe("bytes");
	const sent = world.fetchSpy.mock.calls.at(-1)?.[0] as Request;
	expect(sent.mode).toBe("cors");
	expect(sent.credentials).toBe("omit");
	expect(await coverKeys()).toEqual([COVER_URL()]);

	world.fetchSpy.mockImplementation(offline);
	const again = coverEvent(COVER_URL());
	world.listeners.get("fetch")?.(again.event as never);
	expect(await (await again.response())?.text()).toBe("bytes");
});

test("a cover that is not an image with status 200 is passed on and never kept", async () => {
	for (const reply of [
		() => image("text/html"),
		() => image("image/jpeg", { status: 404 }),
		() => image("image/jpeg", { status: 206 }),
	]) {
		const world = fakeScope(async () => reply());
		createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
		const { event, response } = coverEvent(COVER_URL());
		world.listeners.get("fetch")?.(event as never);
		await response();
		expect(await coverKeys()).toEqual([]);
	}
});

test("when CORS fails the plain request still shows the image but nothing is kept", async () => {
	let calls = 0;
	const world = fakeScope(async () => {
		calls += 1;
		if (calls === 1) throw new TypeError("CORS");
		return image();
	});
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, response } = coverEvent(COVER_URL());
	world.listeners.get("fetch")?.(event as never);
	expect(await (await response())?.text()).toBe("bytes");
	expect(await coverKeys()).toEqual([]);
});

test("without a copy and without a connection the request fails, so the page shows its placeholder", async () => {
	const world = fakeScope(offline);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, response } = coverEvent(COVER_URL());
	world.listeners.get("fetch")?.(event as never);
	await expect(response()).rejects.toThrow();
});

test("the cover cache is bounded: the oldest copies go first", async () => {
	const world = fakeScope(async () => image());
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	for (let n = 0; n < MAX_COVERS + 3; n += 1) {
		const { event, response } = coverEvent(COVER_URL(n));
		world.listeners.get("fetch")?.(event as never);
		await response();
	}
	const keys = await coverKeys();
	expect(keys).toHaveLength(MAX_COVERS);
	expect(keys).not.toContain(COVER_URL(0));
	expect(keys).toContain(COVER_URL(MAX_COVERS + 2));
});

test("activate keeps the cover cache across deploys", async () => {
	await caches.open(COVER_CACHE);
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, settled } = lifecycleEvent();
	world.listeners.get("activate")?.(event as never);
	await settled();
	expect(await caches.keys()).toContain(COVER_CACHE);
});

test("an opaque answer is shown but never kept", async () => {
	const world = fakeScope(async () => {
		return image("image/jpeg", {}, "opaque");
	});
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, response } = coverEvent(COVER_URL());
	world.listeners.get("fetch")?.(event as never);
	await response();
	expect(await coverKeys()).toEqual([]);
});

function shareEvent(form: () => Promise<FormData>) {
	return fetchEvent(`${ORIGIN}${SHARE_PATH}`, {
		method: "POST",
		mode: "navigate",
		formData: form,
	});
}
const formWith = (value: FormDataEntryValue, name = "image") => {
	const data = new FormData();
	data.append(name, value);
	return async () => data;
};

async function sharedEntries() {
	const cache = await caches.open(SHARE_CACHE);
	return cache.keys();
}

test("a shared image is kept in its own cache and the person is sent to «New event» from an image", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const file = new File(["png-bytes"], "poster.png", { type: "image/png" });
	const share = shareEvent(formWith(file));

	world.listeners.get("fetch")?.(share.event as never);
	const response = await share.response();

	expect(response?.status).toBe(303);
	expect(response?.headers.get("Location")).toBe(
		`${ORIGIN}/app/events/new?mode=image&shared=1`,
	);
	const cache = await caches.open(SHARE_CACHE);
	const kept = await cache.match(SHARED_KEY);
	expect(kept?.headers.get("Content-Type")).toBe("image/png");
	expect(Number(kept?.headers.get(SHARED_AT_HEADER))).toBeGreaterThan(0);
	expect(await kept?.text()).toBe("png-bytes");
	expect(await sharedEntries()).toHaveLength(1);
	// Never sent anywhere: the worker does not touch the network for it.
	expect(world.fetchSpy).not.toHaveBeenCalled();
});

test("a second share replaces the first: there is only ever one image", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	for (const text of ["first", "second"]) {
		const share = shareEvent(
			formWith(new File([text], "a.png", { type: "image/png" })),
		);
		world.listeners.get("fetch")?.(share.event as never);
		await share.response();
	}

	expect(await sharedEntries()).toHaveLength(1);
	const cache = await caches.open(SHARE_CACHE);
	expect(await (await cache.match(SHARED_KEY))?.text()).toBe("second");
});

test("a share without a valid image redirects to the app and keeps nothing", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const cases: Array<() => Promise<FormData>> = [
		formWith(new File(["%PDF"], "a.pdf", { type: "application/pdf" })),
		formWith(new File([""], "a.png", { type: "image/png" })),
		formWith(
			new File([new Uint8Array(MAX_SHARED_BYTES + 1)], "a.png", {
				type: "image/png",
			}),
		),
		formWith("just text"),
		formWith("   ", "text"),
		formWith(new File(["x"], "a.png", { type: "image/png" }), "other"),
		async () => {
			throw new TypeError("body already used");
		},
	];
	for (const form of cases) {
		const share = shareEvent(form);
		world.listeners.get("fetch")?.(share.event as never);
		const response = await share.response();
		expect(response?.status).toBe(303);
		expect(response?.headers.get("Location")).toBe(`${ORIGIN}/app`);
	}
	expect(await sharedEntries()).toHaveLength(0);
});

const textForm = (fields: Record<string, string>) => {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.append(name, value);
	return async () => data;
};

test("a shared text or link is kept in the share cache and opens «New event» from a text", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const share = shareEvent(
		textForm({
			title: " Cena ",
			text: "Viernes 21:00 en casa",
			url: "https://x.test/cena",
		}),
	);

	world.listeners.get("fetch")?.(share.event as never);
	const response = await share.response();

	expect(response?.status).toBe(303);
	expect(response?.headers.get("Location")).toBe(
		`${ORIGIN}/app/events/new?mode=text&shared=1`,
	);
	const cache = await caches.open(SHARE_CACHE);
	const kept = await cache.match(SHARED_TEXT_KEY);
	expect(kept?.headers.get("Content-Type")).toMatch(/^text\/plain/);
	expect(Number(kept?.headers.get(SHARED_AT_HEADER))).toBeGreaterThan(0);
	expect(await kept?.text()).toBe(
		"Cena\nViernes 21:00 en casa\nhttps://x.test/cena",
	);
	expect(await sharedEntries()).toHaveLength(1);
	expect(world.fetchSpy).not.toHaveBeenCalled();
});

test("an image wins over text shared with it, and a new share replaces the old one", async () => {
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const first = shareEvent(textForm({ text: "old" }));
	world.listeners.get("fetch")?.(first.event as never);
	await first.response();

	const data = new FormData();
	data.append("text", "caption");
	data.append("image", new File(["png"], "a.png", { type: "image/png" }));
	const second = shareEvent(async () => data);
	world.listeners.get("fetch")?.(second.event as never);
	const response = await second.response();

	expect(response?.headers.get("Location")).toBe(
		`${ORIGIN}/app/events/new?mode=image&shared=1`,
	);
	const cache = await caches.open(SHARE_CACHE);
	expect(await sharedEntries()).toHaveLength(1);
	expect(await cache.match(SHARED_KEY)).toBeDefined();
});

test("a share that cannot be stored still redirects, without the shared flag", async () => {
	const failing = {
		...caches,
		open: async () => {
			throw new Error("quota");
		},
		keys: caches.keys.bind(caches),
		delete: caches.delete.bind(caches),
	} as unknown as CacheStorage;
	const world = fakeScope(online);
	createWorker(
		{ ...world.scope, caches: failing },
		{
			precache: PRECACHE,
			cacheName: CACHE,
		},
	);
	const share = shareEvent(
		formWith(new File(["x"], "a.png", { type: "image/png" })),
	);
	world.listeners.get("fetch")?.(share.event as never);

	expect((await share.response())?.headers.get("Location")).toBe(
		`${ORIGIN}/app`,
	);
});

test("activate keeps the share cache across deploys", async () => {
	await caches.open(SHARE_CACHE);
	const world = fakeScope(online);
	createWorker(world.scope, { precache: PRECACHE, cacheName: CACHE });
	const { event, settled } = lifecycleEvent();
	world.listeners.get("activate")?.(event as never);
	await settled();

	expect(await caches.keys()).toContain(SHARE_CACHE);
});
