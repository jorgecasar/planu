import { expect, test, vi } from "vitest";
import { handlePush, type PushScope } from "./push.js";

/**
 * Contract for HU-1337 in the service worker:
 * - Recognises `data: { kind: "deleted" }`.
 * - Shows «Un plan compartido se ha cancelado» in Spanish and a generic
 *   localized equivalent in English, never leaking title, place, dates or names.
 * - Tapping the notification opens the plan list (`/app`).
 */

const ORIGIN = "https://planu.test";
const HOME_PATH = "/app";
const INBOX_PATH = "/app/inbox";
const INVITE_EN = "You have a new invitation";
const INVITE_ES = "Tienes una invitación nueva";
const DELETED_ES = "Un plan compartido se ha cancelado";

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
		return {
			title: title ?? "",
			body: shown?.body ?? "",
			data: shown?.data,
		};
	};

	return {
		showNotification,
		matchAll,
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

test('a "deleted" push shows «Un plan compartido se ha cancelado» in Spanish and generic text in English without plan details', async () => {
	const payload = {
		notification: {
			title: "MARKER_NOTIF_TITLE_DEL",
			body: "MARKER_NOTIF_BODY_DEL",
		},
		data: {
			kind: "deleted",
			eventId: "MARKER_EV_DEL_1",
			eventTitle: "MARKER_TITLE_DEL",
			location: "MARKER_PLACE_DEL",
			startDate: "2026-07-01",
			ownerName: "MARKER_OWNER_DEL",
			url: "https://evil.test/steal",
		},
	};
	const es = fakePushWorld({ languages: ["es"] });
	const esRegion = fakePushWorld({ languages: ["es-ES"] });
	const en = fakePushWorld({ languages: ["en-US"] });
	const fallback = fakePushWorld({ languages: ["fr"] });

	await es.dispatchPush(payload);
	await esRegion.dispatchPush(payload);
	await en.dispatchPush(payload);
	await fallback.dispatchPush(payload);

	const esNotice = es.lastCall();
	const esRegionNotice = esRegion.lastCall();
	const enNotice = en.lastCall();
	const fallbackNotice = fallback.lastCall();

	expect(esNotice.title.trim().length).toBeGreaterThan(0);
	expect(esNotice.body).toBe(DELETED_ES);
	expect(esRegionNotice.body).toBe(DELETED_ES);
	expect(enNotice.title.trim().length).toBeGreaterThan(0);
	expect(enNotice.body.trim().length).toBeGreaterThan(0);
	expect(enNotice.body).not.toBe(INVITE_EN);
	expect(esNotice.body).not.toBe(INVITE_ES);
	expect(enNotice.body).not.toBe(esNotice.body);
	expect(fallbackNotice.body).toBe(enNotice.body);

	for (const notice of [esNotice, enNotice]) {
		const visible = `${notice.title}\n${notice.body}`;
		const stored = JSON.stringify(notice.data ?? null);
		for (const privateValue of [
			"MARKER_NOTIF_TITLE_DEL",
			"MARKER_NOTIF_BODY_DEL",
			"MARKER_EV_DEL_1",
			"MARKER_TITLE_DEL",
			"MARKER_PLACE_DEL",
			"2026-07-01",
			"MARKER_OWNER_DEL",
			"https://evil.test/steal",
		]) {
			expect(visible).not.toContain(privateValue);
			expect(stored).not.toContain(privateValue);
		}
	}
});

test('tapping a "deleted" notification opens the plan list (/app) when no window is open', async () => {
	const cases = [
		{ kind: "deleted" },
		{ kind: "deleted", eventId: "MARKER_EV_DEL_IGNORED" },
	];

	for (const data of cases) {
		const world = fakePushWorld({ openClients: [] });
		const shown = await world.dispatchPush({ data });
		const { close } = await world.dispatchClick(shown.data);

		expect(close, JSON.stringify(data)).toHaveBeenCalledOnce();
		expect(world.openWindow, JSON.stringify(data)).toHaveBeenCalledOnce();
		expect(
			parseTarget(world.openWindow.mock.calls[0]?.[0]),
			JSON.stringify(data),
		).toEqual({
			origin: ORIGIN,
			pathname: HOME_PATH,
			search: "",
		});
	}
});

test('tapping a "deleted" notification focuses and navigates an open app window to the plan list (/app)', async () => {
	for (const openUrl of [
		`${ORIGIN}${INBOX_PATH}`,
		`${ORIGIN}/app/events/MARKER_EV_OLD`,
	]) {
		const appClient = makeClient(openUrl);
		const world = fakePushWorld({ openClients: [appClient] });
		const shown = await world.dispatchPush({ data: { kind: "deleted" } });
		const { close } = await world.dispatchClick(shown.data);

		expect(close, openUrl).toHaveBeenCalledOnce();
		expect(appClient.focus, openUrl).toHaveBeenCalledOnce();
		expect(appClient.navigate, openUrl).toHaveBeenCalledOnce();
		expect(parseTarget(appClient.navigate.mock.calls[0]?.[0]), openUrl).toEqual(
			{
				origin: ORIGIN,
				pathname: HOME_PATH,
				search: "",
			},
		);
		expect(world.openWindow, openUrl).not.toHaveBeenCalled();
	}
});

test('tapping a "deleted" notification focuses an already-open plan list (/app) window', async () => {
	const profileClient = makeClient(`${ORIGIN}/app/profile`);
	const homeClient = makeClient(`${ORIGIN}${HOME_PATH}`);
	const world = fakePushWorld({ openClients: [profileClient, homeClient] });

	const shown = await world.dispatchPush({ data: { kind: "deleted" } });
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(homeClient.focus).toHaveBeenCalledOnce();
	expect(profileClient.focus).not.toHaveBeenCalled();
	expect(world.openWindow).not.toHaveBeenCalled();
});

test('tapping a "deleted" notification falls back to opening /app when navigate fails', async () => {
	const inboxClient = makeClient(`${ORIGIN}${INBOX_PATH}`);
	inboxClient.navigate.mockRejectedValueOnce(new TypeError("refused"));
	const world = fakePushWorld({ openClients: [inboxClient] });

	const shown = await world.dispatchPush({ data: { kind: "deleted" } });
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: HOME_PATH,
		search: "",
	});
});
