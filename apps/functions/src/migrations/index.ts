import completeEventEnd from "./0001-complete-event-end.js";
import notificationTimeZone from "./0002-notification-time-zone.js";
import linkMemberRole from "./0003-link-member-role.js";
import type { Migration } from "./types.js";

/**
 * Every migration, in id order (ADR 0033). A file that is not listed here is
 * never run; `index.test.ts` checks that none is forgotten.
 */
export const migrations: readonly Migration[] = [
	completeEventEnd,
	notificationTimeZone,
	linkMemberRole,
];
