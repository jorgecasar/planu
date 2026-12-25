import { INBOX_PATH } from "../../domain/inbox-path.js";
import { browserLocales, pickLocale } from "../../domain/pick-locale.js";

/**
 * Invitation pushes (HU-896): what the worker shows, and where a tap leads.
 * The text is fixed and the destination is always the inbox. The only thing
 * taken from the push is the invitation id (HU-958): never shown, and only ever
 * an encoded query value of the inbox path.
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
interface PushMessageEventLike extends PushEventLike {
	data?: { json(): unknown } | null;
}
interface NotificationClickEventLike extends PushEventLike {
	notification: { close(): void; data?: unknown };
}

export function handlePush(scope: PushScope): void {
	scope.addEventListener("push", (event: PushMessageEventLike) => {
		event.waitUntil(showInvitation(scope, pushedInviteId(event)));
	});
	scope.addEventListener(
		"notificationclick",
		(event: NotificationClickEventLike) => {
			event.notification.close();
			const inviteId = inviteIdOf(event.notification.data);
			event.waitUntil(openInbox(scope, inviteId));
		},
	);
}

/** The `inviteId` of a `{ inviteId }` object, if it is a non-blank string. */
function inviteIdOf(data: unknown): string | undefined {
	const id = (data as { inviteId?: unknown } | null | undefined)?.inviteId;
	return typeof id === "string" && id.trim() !== "" ? id : undefined;
}

/** A push with no body, or one that is not JSON, still gets its notice. */
function pushedInviteId(event: PushMessageEventLike): string | undefined {
	try {
		const payload = event.data?.json() as { data?: unknown } | null | undefined;
		return inviteIdOf(payload?.data);
	} catch {
		return undefined;
	}
}

function showInvitation(
	scope: PushScope,
	inviteId: string | undefined,
): Promise<void> {
	const preferred = scope.navigator ? browserLocales(scope.navigator) : [];
	const locale = pickLocale(preferred, Object.keys(BODIES), "en");
	return scope.registration.showNotification("planu", {
		body: BODIES[locale] ?? "",
		icon: "/icons/icon-192.png",
		badge: "/icons/badge-96.png",
		...(inviteId ? { data: { inviteId } } : {}),
	});
}

const inboxTarget = (inviteId: string | undefined): string =>
	inviteId
		? `${INBOX_PATH}?${new URLSearchParams({ invite: inviteId })}`
		: INBOX_PATH;

/**
 * A window already on the inbox, else any app window, else a new one. The inbox
 * window is only reloaded when there is an invitation to point at.
 */
async function openInbox(
	scope: PushScope,
	inviteId: string | undefined,
): Promise<void> {
	const windows = await scope.clients.matchAll({
		type: "window",
		includeUncontrolled: true,
	});
	const app = windows.filter((client) => isAppPath(pathOf(client)));
	const inbox = app.find((client) => pathOf(client) === INBOX_PATH);
	if (inbox && !inviteId) {
		await inbox.focus();
		return;
	}
	const target = inboxTarget(inviteId);
	const open = inbox ?? app[0];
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
