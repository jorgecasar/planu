import { expect, test, vi } from "vitest";
import { handlePush, type PushScope } from "./push.js";

const ORIGIN = "https://planu.test";
const HOME_PATH = "/app";
const INBOX_PATH = "/app/inbox";
const INVITE_EN = "You have a new invitation";
const INVITE_ES = "Tienes una invitación nueva";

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

test('single "starting" push shows generic localized text without event details', async () => {
	const payload = {
		notification: {
			title: "MARKER_NOTIF_TITLE_START",
			body: "MARKER_NOTIF_BODY_START",
		},
		data: {
			kind: "starting",
			eventId: "MARKER_EV_START_1",
			eventTitle: "MARKER_TITLE_START",
			location: "MARKER_LOC_START",
			description: "MARKER_DESC_START",
			url: "https://evil.test/steal",
		},
	};
	const en = fakePushWorld({ languages: ["en-US"] });
	const es = fakePushWorld({ languages: ["es"] });
	const esRegion = fakePushWorld({ languages: ["es-ES"] });
	const fallback = fakePushWorld({ languages: ["fr"] });

	await en.dispatchPush(payload);
	await es.dispatchPush(payload);
	await esRegion.dispatchPush(payload);
	await fallback.dispatchPush(payload);

	const enNotice = en.lastCall();
	const esNotice = es.lastCall();
	const esRegionNotice = esRegion.lastCall();
	const fallbackNotice = fallback.lastCall();

	expect(enNotice.title.trim().length).toBeGreaterThan(0);
	expect(enNotice.body.trim().length).toBeGreaterThan(0);
	expect(esNotice.title.trim().length).toBeGreaterThan(0);
	expect(esNotice.body.trim().length).toBeGreaterThan(0);
	expect(enNotice.body).not.toBe(INVITE_EN);
	expect(esNotice.body).not.toBe(INVITE_ES);
	expect(esNotice.body).not.toBe(enNotice.body);
	expect(esRegionNotice.body).toBe(esNotice.body);
	expect(fallbackNotice.body).toBe(enNotice.body);

	for (const notice of [enNotice, esNotice]) {
		const visible = `${notice.title}\n${notice.body}`;
		const stored = JSON.stringify(notice.data ?? null);
		for (const secret of [
			"MARKER_NOTIF_TITLE_START",
			"MARKER_NOTIF_BODY_START",
			"MARKER_TITLE_START",
			"MARKER_LOC_START",
			"MARKER_DESC_START",
			"https://evil.test/steal",
		]) {
			expect(visible).not.toContain(secret);
			expect(stored).not.toContain(secret);
		}
		expect(visible).not.toContain("MARKER_EV_START_1");
	}
});

test('single "expiring" push shows generic localized text distinct from "starting"', async () => {
	const startingPayload = {
		data: { kind: "starting", eventId: "MARKER_EV_CMP_START" },
	};
	const expiringPayload = {
		notification: {
			title: "MARKER_NOTIF_TITLE_EXP",
			body: "MARKER_NOTIF_BODY_EXP",
		},
		data: {
			kind: "expiring",
			eventId: "MARKER_EV_CMP_EXP",
			eventTitle: "MARKER_TITLE_EXP",
			location: "MARKER_LOC_EXP",
			description: "MARKER_DESC_EXP",
		},
	};
	const enStart = fakePushWorld({ languages: ["en"] });
	const esStart = fakePushWorld({ languages: ["es"] });
	const enExp = fakePushWorld({ languages: ["en"] });
	const esExp = fakePushWorld({ languages: ["es"] });

	await enStart.dispatchPush(startingPayload);
	await esStart.dispatchPush(startingPayload);
	await enExp.dispatchPush(expiringPayload);
	await esExp.dispatchPush(expiringPayload);

	const enExpNotice = enExp.lastCall();
	const esExpNotice = esExp.lastCall();

	expect(enExpNotice.title.trim().length).toBeGreaterThan(0);
	expect(enExpNotice.body.trim().length).toBeGreaterThan(0);
	expect(esExpNotice.title.trim().length).toBeGreaterThan(0);
	expect(esExpNotice.body.trim().length).toBeGreaterThan(0);
	expect(enExpNotice.body).not.toBe(INVITE_EN);
	expect(esExpNotice.body).not.toBe(INVITE_ES);
	expect(enExpNotice.body).not.toBe(enStart.lastCall().body);
	expect(esExpNotice.body).not.toBe(esStart.lastCall().body);
	expect(esExpNotice.body).not.toBe(enExpNotice.body);

	for (const notice of [enExpNotice, esExpNotice]) {
		const visible = `${notice.title}\n${notice.body}`;
		const stored = JSON.stringify(notice.data ?? null);
		for (const secret of [
			"MARKER_NOTIF_TITLE_EXP",
			"MARKER_NOTIF_BODY_EXP",
			"MARKER_TITLE_EXP",
			"MARKER_LOC_EXP",
			"MARKER_DESC_EXP",
		]) {
			expect(visible).not.toContain(secret);
			expect(stored).not.toContain(secret);
		}
		expect(visible).not.toContain("MARKER_EV_CMP_EXP");
	}
});

test("clicking a single event push opens /app/events/<encoded eventId> when no window is open", async () => {
	const cases = [
		{ kind: "starting", eventId: "MARKER_EV_OPEN_START" },
		{ kind: "expiring", eventId: "MARKER_EV_OPEN_EXP" },
		{ kind: "starting", eventId: "ev/1?a=2#b c" },
	] as const;

	for (const data of cases) {
		const world = fakePushWorld({ openClients: [] });
		const shown = await world.dispatchPush({ data });
		const { close } = await world.dispatchClick(shown.data);

		expect(close, data.eventId).toHaveBeenCalledOnce();
		expect(world.openWindow, data.eventId).toHaveBeenCalledOnce();
		expect(
			parseTarget(world.openWindow.mock.calls[0]?.[0]),
			data.eventId,
		).toEqual({
			origin: ORIGIN,
			pathname: `/app/events/${encodeURIComponent(data.eventId)}`,
			search: "",
		});
	}
});

test("clicking a single event push focuses and navigates an open app window to the event page", async () => {
	const appClient = makeClient(`${ORIGIN}/app/profile`);
	const world = fakePushWorld({ openClients: [appClient] });

	const shown = await world.dispatchPush({
		data: { kind: "expiring", eventId: "MARKER_EV_NAV_1" },
	});
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(appClient.focus).toHaveBeenCalledOnce();
	expect(appClient.navigate).toHaveBeenCalledOnce();
	expect(parseTarget(appClient.navigate.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_NAV_1",
		search: "",
	});
	expect(world.openWindow).not.toHaveBeenCalled();
});

test("clicking a single event push focuses a window already on that event page", async () => {
	const otherClient = makeClient(`${ORIGIN}${HOME_PATH}`);
	const eventClient = makeClient(`${ORIGIN}/app/events/MARKER_EV_ALREADY`);
	const world = fakePushWorld({ openClients: [otherClient, eventClient] });

	const shown = await world.dispatchPush({
		data: { kind: "starting", eventId: "MARKER_EV_ALREADY" },
	});
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(eventClient.focus).toHaveBeenCalledOnce();
	expect(otherClient.focus).not.toHaveBeenCalled();
	expect(world.openWindow).not.toHaveBeenCalled();
	if (eventClient.navigate.mock.calls.length > 0) {
		expect(parseTarget(eventClient.navigate.mock.calls[0]?.[0])).toEqual({
			origin: ORIGIN,
			pathname: "/app/events/MARKER_EV_ALREADY",
			search: "",
		});
	}
});

test("clicking a single event push ignores non-app windows and falls back to openWindow when navigate fails", async () => {
	const landingClient = makeClient(`${ORIGIN}/`);
	const landingWorld = fakePushWorld({ openClients: [landingClient] });
	const landingShown = await landingWorld.dispatchPush({
		data: { kind: "starting", eventId: "MARKER_EV_LANDING" },
	});
	await landingWorld.dispatchClick(landingShown.data);

	expect(landingClient.focus).not.toHaveBeenCalled();
	expect(landingClient.navigate).not.toHaveBeenCalled();
	expect(landingWorld.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(landingWorld.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_LANDING",
		search: "",
	});

	const rejectingClient = makeClient(`${ORIGIN}${HOME_PATH}`);
	rejectingClient.navigate.mockRejectedValueOnce(new TypeError("refused"));
	const rejectWorld = fakePushWorld({ openClients: [rejectingClient] });
	const rejectShown = await rejectWorld.dispatchPush({
		data: { kind: "expiring", eventId: "MARKER_EV_FAIL" },
	});
	await rejectWorld.dispatchClick(rejectShown.data);

	expect(rejectWorld.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(rejectWorld.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_FAIL",
		search: "",
	});

	const nullNavClient = makeClient(`${ORIGIN}${HOME_PATH}`);
	nullNavClient.navigate.mockResolvedValueOnce(null);
	const nullWorld = fakePushWorld({ openClients: [nullNavClient] });
	const nullShown = await nullWorld.dispatchPush({
		data: { kind: "starting", eventId: "MARKER_EV_NULL" },
	});
	await nullWorld.dispatchClick(nullShown.data);

	expect(nullWorld.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(nullWorld.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: "/app/events/MARKER_EV_NULL",
		search: "",
	});
});

test("hostile eventId stays encoded under the same-origin /app/events/ path", async () => {
	for (const hostileId of ["https://evil.test/steal?x=1", "../../admin"]) {
		const world = fakePushWorld({ openClients: [] });
		const shown = await world.dispatchPush({
			data: { kind: "starting", eventId: hostileId },
		});
		await world.dispatchClick(shown.data);

		expect(world.openWindow, hostileId).toHaveBeenCalledOnce();
		expect(parseTarget(world.openWindow.mock.calls[0]?.[0]), hostileId).toEqual(
			{
				origin: ORIGIN,
				pathname: `/app/events/${encodeURIComponent(hostileId)}`,
				search: "",
			},
		);
	}
});

test('grouped "starting" push with numeric count shows the count in localized generic text', async () => {
	const groupedPayload = {
		notification: {
			title: "MARKER_GRP_NT",
			body: "MARKER_GRP_NB",
		},
		data: {
			kind: "starting",
			count: 3,
			eventTitle: "MARKER_GRP_TITLE",
			location: "MARKER_GRP_LOC",
		},
	};
	const singlePayload = {
		data: { kind: "starting", eventId: "MARKER_GRP_SINGLE" },
	};
	const enSingle = fakePushWorld({ languages: ["en"] });
	const esSingle = fakePushWorld({ languages: ["es"] });
	const enGrouped = fakePushWorld({ languages: ["en"] });
	const esGrouped = fakePushWorld({ languages: ["es"] });

	await enSingle.dispatchPush(singlePayload);
	await esSingle.dispatchPush(singlePayload);
	await enGrouped.dispatchPush(groupedPayload);
	await esGrouped.dispatchPush(groupedPayload);

	const enNotice = enGrouped.lastCall();
	const esNotice = esGrouped.lastCall();

	expect(enNotice.body).toContain("3");
	expect(esNotice.body).toContain("3");
	expect(enNotice.body).not.toBe(INVITE_EN);
	expect(esNotice.body).not.toBe(INVITE_ES);
	expect(enNotice.body).not.toBe(enSingle.lastCall().body);
	expect(esNotice.body).not.toBe(esSingle.lastCall().body);
	expect(esNotice.body).not.toBe(enNotice.body);

	for (const notice of [enNotice, esNotice]) {
		const visible = `${notice.title}\n${notice.body}`;
		const stored = JSON.stringify(notice.data ?? null);
		for (const secret of [
			"MARKER_GRP_NT",
			"MARKER_GRP_NB",
			"MARKER_GRP_TITLE",
			"MARKER_GRP_LOC",
		]) {
			expect(visible).not.toContain(secret);
			expect(stored).not.toContain(secret);
		}
	}
});

test('grouped "expiring" push with string count shows the count distinct from "starting"', async () => {
	const enStart = fakePushWorld({ languages: ["en"] });
	const esStart = fakePushWorld({ languages: ["es"] });
	const enExp = fakePushWorld({ languages: ["en"] });
	const esExp = fakePushWorld({ languages: ["es"] });

	await enStart.dispatchPush({ data: { kind: "starting", count: "4" } });
	await esStart.dispatchPush({ data: { kind: "starting", count: "4" } });
	await enExp.dispatchPush({
		data: {
			kind: "expiring",
			count: "4",
			eventId: "MARKER_GRP_EXP_ID",
			eventTitle: "MARKER_GRP_EXP_TITLE",
		},
	});
	await esExp.dispatchPush({
		data: {
			kind: "expiring",
			count: "4",
			eventId: "MARKER_GRP_EXP_ID",
			eventTitle: "MARKER_GRP_EXP_TITLE",
		},
	});

	const enNotice = enExp.lastCall();
	const esNotice = esExp.lastCall();

	expect(enNotice.body).toContain("4");
	expect(esNotice.body).toContain("4");
	expect(enNotice.body).not.toBe(INVITE_EN);
	expect(esNotice.body).not.toBe(INVITE_ES);
	expect(enNotice.body).not.toBe(enStart.lastCall().body);
	expect(esNotice.body).not.toBe(esStart.lastCall().body);
	expect(esNotice.body).not.toBe(enNotice.body);
	expect(`${enNotice.title}\n${enNotice.body}`).not.toContain(
		"MARKER_GRP_EXP_TITLE",
	);
	expect(`${enNotice.title}\n${enNotice.body}`).not.toContain(
		"MARKER_GRP_EXP_ID",
	);
	expect(JSON.stringify(enNotice.data ?? null)).not.toContain(
		"MARKER_GRP_EXP_TITLE",
	);
});

test("grouped push with missing or mixed kind shows generic count alert text in en and es", async () => {
	const enStart = fakePushWorld({ languages: ["en"] });
	const esStart = fakePushWorld({ languages: ["es"] });
	const enExp = fakePushWorld({ languages: ["en"] });
	const esExp = fakePushWorld({ languages: ["es"] });
	const enMissing = fakePushWorld({ languages: ["en"] });
	const esMissing = fakePushWorld({ languages: ["es"] });
	const enMixed = fakePushWorld({ languages: ["en"] });
	const esMixed = fakePushWorld({ languages: ["es"] });

	await enStart.dispatchPush({ data: { kind: "starting", count: 3 } });
	await esStart.dispatchPush({ data: { kind: "starting", count: 3 } });
	await enExp.dispatchPush({ data: { kind: "expiring", count: 3 } });
	await esExp.dispatchPush({ data: { kind: "expiring", count: 3 } });
	await enMissing.dispatchPush({ data: { count: 3 } });
	await esMissing.dispatchPush({ data: { count: 3 } });
	await enMixed.dispatchPush({ data: { kind: "mixed", count: 3 } });
	await esMixed.dispatchPush({ data: { kind: "mixed", count: 3 } });

	const missingEn = enMissing.lastCall().body;
	const missingEs = esMissing.lastCall().body;
	const mixedEn = enMixed.lastCall().body;
	const mixedEs = esMixed.lastCall().body;

	expect(missingEn).toContain("3");
	expect(missingEs).toContain("3");
	expect(mixedEn).toBe(missingEn);
	expect(mixedEs).toBe(missingEs);
	expect(missingEn).not.toBe(INVITE_EN);
	expect(missingEs).not.toBe(INVITE_ES);
	expect(missingEn).not.toBe(enStart.lastCall().body);
	expect(missingEs).not.toBe(esStart.lastCall().body);
	expect(missingEn).not.toBe(enExp.lastCall().body);
	expect(missingEs).not.toBe(esExp.lastCall().body);
	expect(missingEs).not.toBe(missingEn);
});

test("clicking a grouped push opens /app when no window is open, even if eventId is present", async () => {
	const cases = [
		{ kind: "starting", count: 3 },
		{ count: "2" },
		{ kind: "expiring", count: 3, eventId: "MARKER_GRP_EV_IGNORED" },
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

test("clicking a grouped push focuses and navigates an open app window to /app", async () => {
	for (const openUrl of [`${ORIGIN}/app/events/e1`, `${ORIGIN}${INBOX_PATH}`]) {
		const appClient = makeClient(openUrl);
		const world = fakePushWorld({ openClients: [appClient] });
		const shown = await world.dispatchPush({
			data: { kind: "starting", count: 3 },
		});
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

test("clicking a grouped push focuses an already-open /app window without opening a new one", async () => {
	const profileClient = makeClient(`${ORIGIN}/app/profile`);
	const homeClient = makeClient(`${ORIGIN}${HOME_PATH}`);
	const world = fakePushWorld({ openClients: [profileClient, homeClient] });

	const shown = await world.dispatchPush({ data: { count: 2 } });
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(homeClient.focus).toHaveBeenCalledOnce();
	expect(profileClient.focus).not.toHaveBeenCalled();
	expect(world.openWindow).not.toHaveBeenCalled();
	if (homeClient.navigate.mock.calls.length > 0) {
		expect(parseTarget(homeClient.navigate.mock.calls[0]?.[0])).toEqual({
			origin: ORIGIN,
			pathname: HOME_PATH,
			search: "",
		});
	}
});

test("clicking a grouped push falls back to openWindow when navigate fails", async () => {
	const inboxClient = makeClient(`${ORIGIN}${INBOX_PATH}`);
	inboxClient.navigate.mockRejectedValueOnce(new TypeError("refused"));
	const world = fakePushWorld({ openClients: [inboxClient] });

	const shown = await world.dispatchPush({
		data: { kind: "mixed", count: 5 },
	});
	const { close } = await world.dispatchClick(shown.data);

	expect(close).toHaveBeenCalledOnce();
	expect(world.openWindow).toHaveBeenCalledOnce();
	expect(parseTarget(world.openWindow.mock.calls[0]?.[0])).toEqual({
		origin: ORIGIN,
		pathname: HOME_PATH,
		search: "",
	});
});

test("count below 2 or invalid does not trigger grouped mode when eventId is present", async () => {
	for (const badCount of [1, 0, "1", "abc", -3, 1.5]) {
		const world = fakePushWorld({ openClients: [] });
		const shown = await world.dispatchPush({
			data: {
				kind: "starting",
				count: badCount,
				eventId: "MARKER_SINGLE_LOW_COUNT",
			},
		});
		await world.dispatchClick(shown.data);

		expect(world.openWindow, String(badCount)).toHaveBeenCalledOnce();
		expect(
			parseTarget(world.openWindow.mock.calls[0]?.[0]),
			String(badCount),
		).toEqual({
			origin: ORIGIN,
			pathname: "/app/events/MARKER_SINGLE_LOW_COUNT",
			search: "",
		});
	}
});
