import { expect, test, vi } from "vitest";
import { handlePush, type PushScope } from "./push.js";

/**
 * Contract for HU-1316 in the service worker:
 * - Recognises a "changed" push (`data.kind === "changed"`).
 * - Shows a generic "shared plan changed" message (no title/place/dates/names).
 * - Tapping the notification opens the plan (`/app/events/{eventId}`).
 */

const ORIGIN = "https://planu.test";
const INBOX_PATH = "/app/inbox";
const CHANGED_ES = "Un plan compartido ha cambiado";
const CHANGED_EN_HINT = "changed";

type Listener = (event: never) => void;

interface FakeWindowClient {
	url: string;
	focus: ReturnType<typeof vi.fn<() => Promise<FakeWindowClient>>>;
	navigate: ReturnType<
		typeof vi.fn<(url: string) => Promise<FakeWindowClient | null>>
	>;
}

function makeClient(url: string): FakeWindowClient {
	const client: FakeWindowClient = {
		url,
		focus: vi.fn(async () => client),
		navigate: vi.fn(async (target: string) => {
			client.url = new URL(target, ORIGIN).href;
			return client;
		}),
	};
	return client;
}

function makeNavigator(languages: readonly string[]): Navigator {
	return {
		languages,
		language: languages[0] ?? "",
	} as unknown as Navigator;
}

function fakePushWorld(
	options: {
		openClients?: FakeWindowClient[];
		languages?: readonly string[];
	} = {},
) {
	const listeners = new Map<string, Listener[]>();
	const showNotification = vi.fn(
		async (_title: string, _options: NotificationOptions) => {},
	);
	const matchAll = vi.fn(async () => options.openClients ?? []);
	const openWindow = vi.fn(async (url: string) =>
		makeClient(new URL(url, ORIGIN).href),
	);
	const scope: PushScope = {
		addEventListener(type, listener) {
			listeners.set(type, [...(listeners.get(type) ?? []), listener]);
		},
		clients: { matchAll, openWindow },
		registration: { showNotification },
		location: { origin: ORIGIN },
		...(options.languages
			? { navigator: makeNavigator(options.languages) }
			: {}),
	};
	handlePush(scope);

	const dispatchPush = async (
		payload: unknown,
	): Promise<NotificationOptions> => {
		const pending: Promise<unknown>[] = [];
		const event = {
			data: { json: () => payload },
			waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
		};
		for (const listener of listeners.get("push") ?? []) {
			listener(event as never);
		}
		await Promise.all(pending);
		const [, shown] = showNotification.mock.calls.at(-1) ?? [];
		return shown ?? {};
	};

	const dispatchClick = async (data: unknown) => {
		const close = vi.fn();
		const pending: Promise<unknown>[] = [];
		const event = {
			notification: { close, data },
			waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
		};
		for (const listener of listeners.get("notificationclick") ?? []) {
			listener(event as never);
		}
		await Promise.all(pending);
		return { close };
	};

	const lastCall = () => {
		const [title, shown] = showNotification.mock.calls.at(-1) ?? [];
		return { title: title ?? "", body: shown?.body ?? "", data: shown?.data };
	};

	return {
		showNotification,
		openWindow,
		dispatchPush,
		dispatchClick,
		lastCall,
	};
}

function parseTarget(raw: string | undefined) {
	if (!raw) return null;
	const parsed = new URL(raw, ORIGIN);
	return {
		origin: parsed.origin,
		pathname: parsed.pathname,
		search: parsed.search,
	};
}

test('a "changed" push shows a generic changed-plan message without plan details', async () => {
	const payload = {
		notification: {
			title: "MARKER_NOTIF_TITLE_1316",
			body: "MARKER_NOTIF_BODY_1316",
		},
		data: {
			kind: "changed",
			eventId: "MARKER_EV_CHANGED_1316",
			eventTitle: "MARKER_TITLE_1316",
			location: "MARKER_PLACE_1316",
			startDate: "2026-07-01",
			ownerName: "MARKER_OWNER_1316",
			url: "https://evil.test/steal",
		},
	};
	const es = fakePushWorld({ languages: ["es"] });
	const en = fakePushWorld({ languages: ["en-US"] });

	await es.dispatchPush(payload);
	await en.dispatchPush(payload);

	const esNotice = es.lastCall();
	const enNotice = en.lastCall();

	expect(esNotice.body).toBe(CHANGED_ES);
	expect(enNotice.body.toLowerCase()).toContain(CHANGED_EN_HINT);
	expect(enNotice.body).not.toBe(esNotice.body);

	for (const notice of [esNotice, enNotice]) {
		const visible = `${notice.title}\n${notice.body}`;
		const stored = JSON.stringify(notice.data ?? null);
		for (const privateValue of [
			"MARKER_NOTIF_TITLE_1316",
			"MARKER_NOTIF_BODY_1316",
			"MARKER_TITLE_1316",
			"MARKER_PLACE_1316",
			"2026-07-01",
			"MARKER_OWNER_1316",
			"https://evil.test/steal",
		]) {
			expect(visible).not.toContain(privateValue);
			expect(stored).not.toContain(privateValue);
		}
	}
});

test('tapping a "changed" notification opens the plan', async () => {
	const world = fakePushWorld({ openClients: [] });
	const shown = await world.dispatchPush({
		data: { kind: "changed", eventId: "MARKER_EV_OPEN_1316" },
	});
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_OPEN_1316",
		search: "",
	});
});

test('tapping a "changed" notification focuses an open app window on the plan', async () => {
	const appClient = makeClient(`${ORIGIN}${INBOX_PATH}`);
	const world = fakePushWorld({ openClients: [appClient] });
	const shown = await world.dispatchPush({
		data: { kind: "changed", eventId: "MARKER_EV_FOCUS_1316" },
	});
	await world.dispatchClick(shown.data);

	expect(appClient.focus).toHaveBeenCalledOnce();
	expect(parseTarget(appClient.navigate.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_FOCUS_1316",
		search: "",
	});
	expect(world.openWindow).not.toHaveBeenCalled();
});
