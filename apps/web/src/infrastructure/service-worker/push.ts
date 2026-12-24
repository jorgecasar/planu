import { INBOX_PATH } from "../../domain/inbox-path.js";
import { browserLocales, pickLocale } from "../../domain/pick-locale.js";

/**
 * Invitation pushes (HU-896): what the worker shows, and where a tap leads.
 * The text is fixed and the destination is always the inbox, so nothing the
 * push carries is ever shown or followed.
 */

/** `msg()` needs the page's locale setup, which the worker does not have. */
const BODIES: Readonly<Record<string, string>> = {
	en: "You have a new invitation",
	es: "Tienes una invitación nueva",
};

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
interface NotificationClickEventLike extends PushEventLike {
	notification: { close(): void };
}

export function handlePush(scope: PushScope): void {
	scope.addEventListener("push", (event: PushEventLike) => {
		event.waitUntil(showInvitation(scope));
	});
	scope.addEventListener(
		"notificationclick",
		(event: NotificationClickEventLike) => {
			event.notification.close();
			event.waitUntil(openInbox(scope));
		},
	);
}

function showInvitation(scope: PushScope): Promise<void> {
	const preferred = scope.navigator ? browserLocales(scope.navigator) : [];
	const locale = pickLocale(preferred, Object.keys(BODIES), "en");
	return scope.registration.showNotification("planu", {
		body: BODIES[locale] ?? "",
		icon: "/icons/icon-192.png",
	});
}

/** A window already on the inbox, else any app window, else a new one. */
async function openInbox(scope: PushScope): Promise<void> {
	const windows = await scope.clients.matchAll({
		type: "window",
		includeUncontrolled: true,
	});
	const app = windows.filter((client) => isAppPath(pathOf(client)));
	const inbox = app.find((client) => pathOf(client) === INBOX_PATH);
	if (inbox) {
		await inbox.focus();
		return;
	}
	const [other] = app;
	if (other && (await moveToInbox(other))) return;
	await scope.clients.openWindow(`${scope.location.origin}${INBOX_PATH}`);
}

/** `false` when the browser refuses, as for a window this worker does not control. */
async function moveToInbox(client: AppWindow): Promise<boolean> {
	try {
		await client.focus();
		return (await client.navigate(INBOX_PATH)) !== null;
	} catch {
		return false;
	}
}

const pathOf = (client: AppWindow): string => new URL(client.url).pathname;

const isAppPath = (path: string): boolean =>
	path === "/app" || path.startsWith("/app/");
