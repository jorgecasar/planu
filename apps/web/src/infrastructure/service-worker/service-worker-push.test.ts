import { expect, test, vi } from "vitest";
import { createWorker, type WorkerScope } from "./service-worker.js";
import { SHELL_CACHE_PREFIX, SHELL_URL } from "./sw-core.js";

const ORIGIN = "https://planu.test";
const PRECACHE = [SHELL_URL];
const CACHE = `${SHELL_CACHE_PREFIX}current`;
const INBOX_PATH = "/app/inbox";

type Listener = (event: never) => void;

interface FakeWindowClient {
	id: string;
	type: "window";
	url: string;
	focused: boolean;
	visibilityState: DocumentVisibilityState;
	focus: ReturnType<typeof vi.fn<() => Promise<FakeWindowClient>>>;
	navigate: ReturnType<
		typeof vi.fn<(url: string) => Promise<FakeWindowClient | null>>
	>;
}

let nextClientId = 0;

function makeClient(url: string): FakeWindowClient {
	const client: FakeWindowClient = {
		id: `client-${++nextClientId}`,
		type: "window",
		url,
		focused: false,
		visibilityState: "hidden",
		focus: vi.fn(async () => {
			client.focused = true;
			client.visibilityState = "visible";
			return client;
		}),
		navigate: vi.fn(async (target: string) => {
			client.url = new URL(target, ORIGIN).href;
			return client;
		}),
	};
	return client;
}

/** A worker scope with push notification and window client fakes. */
function fakeScope(openClients: FakeWindowClient[] = []) {
	const listeners = new Map<string, Listener[]>();
	const skipWaiting = vi.fn(async () => {});
	const claim = vi.fn(async () => {});
	const matchAll = vi.fn(async (_options?: { type?: string }) => openClients);
	const openWindow = vi.fn(async (url: string) =>
		makeClient(new URL(url, ORIGIN).href),
	);
	const showNotification = vi.fn(
		async (_title: string, _options?: NotificationOptions) => {},
	);
	const fetchSpy = vi.fn(async (_request: Request) => new Response("ok"));

	const scope = {
		addEventListener: (type: string, listener: Listener) => {
			listeners.set(type, [...(listeners.get(type) ?? []), listener]);
		},
		skipWaiting,
		clients: { claim, matchAll, openWindow },
		registration: { showNotification },
		caches,
		fetch: (request: Request) => fetchSpy(request),
		location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
	};

	const dispatch = (type: string, event: unknown): number => {
		const handlers = listeners.get(type) ?? [];
		for (const handler of handlers) handler(event as never);
		return handlers.length;
	};

	return {
		scope,
		listeners,
		dispatch,
		matchAll,
		openWindow,
		showNotification,
	};
}

function pushEvent(
	payload:
		| { kind: "json"; value: unknown }
		| { kind: "raw"; value: string }
		| { kind: "empty" },
) {
	const pending: Promise<unknown>[] = [];
	const data =
		payload.kind === "empty"
			? null
			: payload.kind === "raw"
				? {
						text: () => payload.value,
						json: () => JSON.parse(payload.value) as unknown,
					}
				: {
						text: () => JSON.stringify(payload.value),
						json: () => payload.value,
					};
	return {
		event: {
			data,
			waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
		},
		waitUntilCount: () => pending.length,
		settled: () => Promise.all(pending),
	};
}

function notificationClickEvent(
	notificationInit: {
		data?: unknown;
		tag?: string;
		title?: string;
		body?: string;
	} = {},
) {
	const close = vi.fn();
	const pending: Promise<unknown>[] = [];
	const event = {
		action: "",
		notification: {
			close,
			data: notificationInit.data,
			tag: notificationInit.tag ?? "",
			title: notificationInit.title ?? "",
			body: notificationInit.body ?? "",
		},
		waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
	};
	return {
		event,
		close,
		waitUntilCount: () => pending.length,
		settled: () => Promise.all(pending),
	};
}

function resolveTarget(raw: string | undefined): {
	origin: string;
	pathname: string;
} | null {
	if (!raw) return null;
	const parsed = new URL(raw, ORIGIN);
	return { origin: parsed.origin, pathname: parsed.pathname };
}

test("shows a notification on push and keeps the worker alive with waitUntil", async () => {
	const world = fakeScope();
	let finishShow: (() => void) | undefined;
	world.showNotification.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				finishShow = resolve;
			}),
	);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: {
			notification: {
				title: "planu",
				body: "You have a new invitation",
			},
			data: { type: "invitation", url: INBOX_PATH },
		},
	});
	const handled = world.dispatch("push", push.event);

	expect(handled).toBeGreaterThan(0);
	expect(push.waitUntilCount()).toBeGreaterThan(0);

	let settled = false;
	const waiting = push.settled().then(() => {
		settled = true;
	});
	await Promise.resolve();
	expect(world.showNotification).toHaveBeenCalledOnce();
	expect(settled).toBe(false);

	finishShow?.();
	await waiting;
	expect(settled).toBe(true);

	const [title] = world.showNotification.mock.calls[0] ?? [];
	expect(typeof title).toBe("string");
	expect((title ?? "").trim().length).toBeGreaterThan(0);
});

test("shows generic text for a data-only invitation push without leaking private details", async () => {
	const world = fakeScope();
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: {
			data: {
				type: "invitation",
				invitationId: "MARKER_INV_HU896",
				eventTitle: "MARKER_EVENT_HU896",
				invitedByName: "MARKER_SENDER_HU896",
				eventLocation: "MARKER_PLACE_HU896",
			},
		},
	});
	world.dispatch("push", push.event);
	await push.settled();

	expect(world.showNotification).toHaveBeenCalledOnce();
	const [title, options] = world.showNotification.mock.calls[0] ?? [];
	const visibleText = `${title ?? ""}\n${options?.body ?? ""}`;
	expect((title ?? "").trim().length).toBeGreaterThan(0);
	expect(visibleText).not.toContain("MARKER_INV_HU896");
	expect(visibleText).not.toContain("MARKER_EVENT_HU896");
	expect(visibleText).not.toContain("MARKER_SENDER_HU896");
	expect(visibleText).not.toContain("MARKER_PLACE_HU896");
});

test("still shows a generic notification when the push payload is empty or malformed", async () => {
	const payloads = [
		{ kind: "empty" as const },
		{ kind: "raw" as const, value: "not-valid-json{" },
	];

	for (const payload of payloads) {
		const world = fakeScope();
		createWorker(world.scope as unknown as WorkerScope, {
			precache: PRECACHE,
			cacheName: CACHE,
		});

		const push = pushEvent(payload);
		world.dispatch("push", push.event);
		await expect(push.settled()).resolves.toBeDefined();

		expect(world.showNotification).toHaveBeenCalledOnce();
		const [title] = world.showNotification.mock.calls[0] ?? [];
		expect((title ?? "").trim().length).toBeGreaterThan(0);
	}
});

test("clicking the notification closes it and opens the invitations inbox when no window is open", async () => {
	const world = fakeScope([]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: {
			data: { type: "invitation", url: INBOX_PATH },
		},
	});
	world.dispatch("push", push.event);
	await push.settled();

	const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
	const click = notificationClickEvent({
		data: shownOptions?.data,
		...(shownOptions?.tag ? { tag: shownOptions.tag } : {}),
	});
	const handled = world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(handled).toBeGreaterThan(0);
	expect(click.waitUntilCount()).toBeGreaterThan(0);
	expect(click.close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(resolveTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: INBOX_PATH,
	});
});

test("clicking the notification focuses an open window already on the invitations inbox", async () => {
	const inboxClient = makeClient(`${ORIGIN}${INBOX_PATH}`);
	const world = fakeScope([inboxClient]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: { data: { type: "invitation", url: INBOX_PATH } },
	});
	world.dispatch("push", push.event);
	await push.settled();

	const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
	const click = notificationClickEvent({ data: shownOptions?.data });
	world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(click.close).toHaveBeenCalledOnce();
	expect(world.matchAll).toHaveBeenCalledWith(
		expect.objectContaining({ type: "window" }),
	);
	expect(inboxClient.focus).toHaveBeenCalledOnce();
	expect(world.openWindow).not.toHaveBeenCalled();
});

test("clicking the notification focuses and navigates an open app window to the invitations inbox", async () => {
	const appClient = makeClient(`${ORIGIN}/app`);
	const world = fakeScope([appClient]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: { data: { type: "invitation", url: INBOX_PATH } },
	});
	world.dispatch("push", push.event);
	await push.settled();

	const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
	const click = notificationClickEvent({ data: shownOptions?.data });
	world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(click.close).toHaveBeenCalledOnce();
	expect(appClient.focus).toHaveBeenCalledOnce();
	expect(appClient.navigate).toHaveBeenCalledOnce();
	expect(resolveTarget(appClient.navigate.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: INBOX_PATH,
	});
	expect(world.openWindow).not.toHaveBeenCalled();
});

test("prefers an existing inbox window over another open app window", async () => {
	const profileClient = makeClient(`${ORIGIN}/app/profile`);
	const inboxClient = makeClient(`${ORIGIN}${INBOX_PATH}`);
	const world = fakeScope([profileClient, inboxClient]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: { data: { type: "invitation", url: INBOX_PATH } },
	});
	world.dispatch("push", push.event);
	await push.settled();

	const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
	const click = notificationClickEvent({ data: shownOptions?.data });
	world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(click.close).toHaveBeenCalledOnce();
	expect(inboxClient.focus).toHaveBeenCalledOnce();
	expect(profileClient.focus).not.toHaveBeenCalled();
	expect(profileClient.navigate).not.toHaveBeenCalled();
	expect(world.openWindow).not.toHaveBeenCalled();
});

test("clicking a notification with no data still opens the invitations inbox", async () => {
	const world = fakeScope([]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const click = notificationClickEvent({ data: undefined });
	world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(click.close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(resolveTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: INBOX_PATH,
	});
});

test("rejects external or unsafe URLs and opens the same-origin invitations inbox instead", async () => {
	for (const unsafeUrl of [
		"https://evil.test/app/inbox",
		"//evil.test/app/inbox",
		"javascript:alert(1)",
		"/privacy.html",
	]) {
		const world = fakeScope([]);
		createWorker(world.scope as unknown as WorkerScope, {
			precache: PRECACHE,
			cacheName: CACHE,
		});

		const push = pushEvent({
			kind: "json",
			value: { data: { type: "invitation", url: unsafeUrl } },
		});
		world.dispatch("push", push.event);
		await push.settled();

		const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
		const click = notificationClickEvent({ data: shownOptions?.data });
		world.dispatch("notificationclick", click.event);
		await click.settled();

		expect(world.openWindow, unsafeUrl).toHaveBeenCalledOnce();
		expect(
			resolveTarget(world.openWindow.mock.calls[0]?.[0]),
			unsafeUrl,
		).toEqual({
			origin: ORIGIN,
			pathname: INBOX_PATH,
		});
	}
});

test("falls back to opening a new inbox window when navigating an existing window fails", async () => {
	const appClient = makeClient(`${ORIGIN}/app/profile`);
	appClient.navigate.mockRejectedValueOnce(new TypeError("Cannot navigate"));
	const world = fakeScope([appClient]);
	createWorker(world.scope as unknown as WorkerScope, {
		precache: PRECACHE,
		cacheName: CACHE,
	});

	const push = pushEvent({
		kind: "json",
		value: { data: { type: "invitation", url: INBOX_PATH } },
	});
	world.dispatch("push", push.event);
	await push.settled();

	const [, shownOptions] = world.showNotification.mock.calls[0] ?? [];
	const click = notificationClickEvent({ data: shownOptions?.data });
	world.dispatch("notificationclick", click.event);
	await click.settled();

	expect(click.close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(resolveTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: INBOX_PATH,
	});
});
