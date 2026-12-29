import "./install/install-toast.js";
import "./new-plan-link.js";
import "./notifications/time-zone-sync.js";
import "./sharing/share-link-redeem.js";
import "./sharing/share-preview-page.js";
import "./undo-delete-toast.js";

import {
	createPendingEventDeletion,
	type PendingDeletion,
	type PendingEventDeletion,
} from "../application/delete-event.js";
import { hasAdminClaim } from "../application/is-admin.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import type { SessionUser } from "../application/ports/session.js";
import { getLocale } from "../i18n/localization.js";
import {
	loadWebAwesomeTranslation,
	type RegisterTranslation,
} from "../i18n/web-awesome-translation.js";

/**
 * What `app-shell` loads once it has painted, behind its one dynamic import
 * for it (#795): each `import()` of its own cost the shell (and the entry's
 * preload map) bytes, and the shell sits at its gzip budget.
 *
 * - The install invitation (#781): this only defines `<planu-install-toast>`,
 *   which asks for the install port only once there is a session.
 * - `<planu-tz>` (HU-1084), the time zone sync, idle without a session too.
 * - `<planu-undo-delete>` (#1181) and the use case that holds a deletion.
 * - The share link page: here, as an `import()` of its own did not fit in the
 *   shell's budget.
 * - What a session needs (`onSession`): whether it is an admin's, as the
 *   header menu and the admin route both wait on a token read anyway, and the
 *   inbox (#804), which someone signed out never downloads.
 * - `<planu-webmcp>` (ADR 0039), only with `document.modelContext`.
 * - The Web Awesome terms in the page's language: the Spanish ones stay a
 *   chunk of their own, so an English reader downloads nothing more.
 *
 * `register` is Web Awesome's `registerTranslation`, handed in by the shell:
 * importing Web Awesome's localize module from this chunk made Rollup split it
 * out of the shared Web Awesome code into a chunk every view then imports.
 * The default export, not a named one: the shell reads it by name and the
 * name cannot be minified.
 */
export default function afterFirstPaint(
	register: RegisterTranslation,
): Promise<void> {
	offerWebMcpTools();
	return loadWebAwesomeTranslation(getLocale(), register);
}

/** Without `document.modelContext` not even the chunk is downloaded. */
function offerWebMcpTools(): void {
	if (!(document as { modelContext?: unknown }).modelContext) return;
	// A chunk lost to a deploy only costs the agent its tools until a reload.
	import("./webmcp/webmcp-element.js")
		.then((m) => m.mountWebMcp())
		.catch(reportError);
}

/**
 * Brings the inbox's count and page, once there is a session, and tells whether
 * it is an admin's. Without the inbox's chunk (offline, no kept copy) the menu
 * entry just has no count: the listing shows the invitations too.
 */
export function onSession(
	user: SessionUser | null | undefined,
): Promise<boolean> {
	if (user) import("./inbox/inbox.js").catch(() => {});
	return hasAdminClaim(user);
}

/**
 * Holds a plan's deletion so it can be undone (#1181), creating the holder the
 * first time. `publish` gets what pages must hide, every time it changes.
 */
export function scheduleDeletion(
	current: PendingEventDeletion | undefined,
	repository: EventRepositoryPort | undefined,
	{ id, ownerUid }: PendingDeletion,
	publish: (plans: Pick<PendingEventDeletion, "isHidden">) => void,
): PendingEventDeletion | undefined {
	if (!repository) return current;
	const deletion = current ?? createPendingEventDeletion(repository);
	if (!current) {
		deletion.subscribe(() => publish({ isHidden: deletion.isHidden }));
	}
	deletion.schedule(id, ownerUid);
	return deletion;
}

/** Pages few people open: their `import()` weighs here and not in the shell. */
export const loadNotificationSettings = () =>
	import("./settings/notification-settings-view.js");
export const loadAdmin = () => import("./admin/admin-view.js");
