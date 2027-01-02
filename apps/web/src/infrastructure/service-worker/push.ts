import { INBOX_PATH } from "../../domain/inbox-path.js";
import { browserLocales, pickLocale } from "../../domain/pick-locale.js";

import {
	type Notice,
	noticeOf,
	type Target,
	TEXTS,
	targetOf,
} from "./push-alerts.js";

/**
 * Invitation pushes (HU-896), event alerts (HU-1017), deleted plans (HU-1337)
 * and changed ones (HU-1316): what the worker shows, and where a tap leads.
 * The text is fixed; ids taken from the push are never shown, and only ever an encoded part of an app path.
 */

interface AppWindow {
	url: string;
	focus(): Promise<unknown>;
	navigate(url: string): Promise<unknown>;
}

export interface PushScope {
	addEventListener(type: string, listener: (event: never) => void): void;
	clients: {
		matchAll(options: {
			type: "window";
			includeUncontrolled: boolean;
		}): Promise<readonly AppWindow[]>;
		openWindow(url: string): Promise<unknown>;
	};
	registration: {
		showNotification(
			title: string,
			options: NotificationOptions,
		): Promise<void>;
	};
	location: { origin: string };
	navigator?: Navigator;
}

interface PushEventLike {
	waitUntil(promise: Promise<unknown>): void;
}
interface PushMessageEventLike extends PushEventLike {
	data?: { json(): unknown } | null;
}
interface NotificationClickEventLike extends PushEventLike {
	notification: { close(): void; data?: unknown };
}

export function handlePush(scope: PushScope): void {
	scope.addEventListener("push", (event: PushMessageEventLike) => {
		event.waitUntil(showNotice(scope, noticeOf(pushedData(event))));
	});
	scope.addEventListener(
		"notificationclick",
		(event: NotificationClickEventLike) => {
			event.notification.close();
			const target = targetOf(event.notification.data);
			event.waitUntil(openPage(scope, pageOf(target)));
		},
	);
}

/** A push with no body, or one that is not JSON, still gets its notice. */
function pushedData(event: PushMessageEventLike): unknown {
	try {
		const payload = event.data?.json() as { data?: unknown } | null | undefined;
		return payload?.data;
	} catch {
		return undefined;
	}
}

function showNotice(scope: PushScope, notice: Notice): Promise<void> {
	const preferred = scope.navigator ? browserLocales(scope.navigator) : [];
	const locale = pickLocale(preferred, Object.keys(TEXTS), "en");
	const texts = TEXTS[locale];
	return scope.registration.showNotification("planu", {
		body: texts ? notice.body(texts) : "",
		icon: "/icons/icon-192.png",
		badge: "/icons/badge-96.png",
		...(notice.target ? { data: notice.target } : {}),
	});
}

interface Page {
	path: string;
	query?: string;
}

function pageOf(target: Target | undefined): Page {
	if (!target) return { path: INBOX_PATH };
	if ("home" in target) return { path: "/app" };
	if ("eventId" in target) {
		return { path: `/app/events/${encodeURIComponent(target.eventId)}` };
	}
	const query = new URLSearchParams({ invite: target.inviteId });
	return { path: INBOX_PATH, query: `?${query}` };
}

/**
 * A window already on the page, else any app window, else a new one. A window
 * on the page is only reloaded when there is a query to point it at.
 */
async function openPage(scope: PushScope, page: Page): Promise<void> {
	const windows = await scope.clients.matchAll({
		type: "window",
		includeUncontrolled: true,
	});
	const app = windows.filter((client) => isAppPath(pathOf(client)));
	const onPage = app.find((client) => pathOf(client) === page.path);
	if (onPage && !page.query) {
		await onPage.focus();
		return;
	}
	const target = `${page.path}${page.query ?? ""}`;
	const open = onPage ?? app[0];
	if (open && (await moveTo(open, target))) return;
	await scope.clients.openWindow(`${scope.location.origin}${target}`);
}

/** `false` when the browser refuses, as for a window this worker does not control. */
async function moveTo(client: AppWindow, target: string): Promise<boolean> {
	try {
		await client.focus();
		return (await client.navigate(target)) !== null;
	} catch {
		return false;
	}
}

const pathOf = (client: AppWindow): string => new URL(client.url).pathname;

const isAppPath = (path: string): boolean =>
	path === "/app" || path.startsWith("/app/");
