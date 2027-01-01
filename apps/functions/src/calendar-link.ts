import { createHash, randomBytes } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import type { CallerAuth } from "./admin-guard.js";
import { dailyWindow, requireVerified } from "./share-link.js";

// A calendar app keeps polling one URL, so the link outlives a share link.
const LINK_TTL_MS = 365 * 86_400_000;
const CREATIONS_PER_DAY = 30;

/** What is stored for a link: the token itself never is, only its hash. */
export interface CalendarLinkRecord {
	ownerUid: string;
	tokenHash: string;
	createdAt: Date;
	expiresAt: Date;
}

export interface CalendarLinkStore {
	/** Atomically counts one use of `key`; false when `cap` is already spent. */
	reserve(key: string, cap: number, expiresAt: Date): Promise<boolean>;
	/** Replaces any previous link of the owner. */
	save(record: CalendarLinkRecord): Promise<void>;
	find(ownerUid: string): Promise<CalendarLinkRecord | undefined>;
	/** Deletes the owner's link; false when there was none. */
	remove(ownerUid: string): Promise<boolean>;
}

export interface CalendarLinkDeps {
	store: CalendarLinkStore;
	now: () => Date;
}

/** No input is read: the account is the only thing a call can act on. */
export interface CalendarLinkCall {
	auth?: CallerAuth | undefined;
}

async function reserveCreation(
	uid: string,
	now: Date,
	store: CalendarLinkStore,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const key = `calendarLink_${uid}_${day}`;
	if (!(await store.reserve(key, CREATIONS_PER_DAY, dayEnd))) {
		throw new HttpsError("resource-exhausted", "Daily link limit reached");
	}
}

/** Creates or replaces the link; the token is returned once, never logged. */
export async function handleCreateCalendarLink(
	{ auth }: CalendarLinkCall,
	{ store, now }: CalendarLinkDeps,
): Promise<{ token: string; expiresAt: string }> {
	const uid = requireVerified(auth);
	const createdAt = now();
	await reserveCreation(uid, createdAt, store);
	const token = randomBytes(32).toString("base64url");
	const expiresAt = new Date(createdAt.getTime() + LINK_TTL_MS);
	await store.save({
		ownerUid: uid,
		tokenHash: createHash("sha256").update(token).digest("hex"),
		createdAt,
		expiresAt,
	});
	// Callable responses cannot carry a Date: it would be encoded as `{}`.
	return { token, expiresAt: expiresAt.toISOString() };
}

export async function handleGetCalendarLinkStatus(
	{ auth }: CalendarLinkCall,
	{ store, now }: CalendarLinkDeps,
): Promise<{ active: boolean; createdAt?: string; expiresAt?: string }> {
	const link = await store.find(requireVerified(auth));
	if (!link) return { active: false };
	return {
		active: link.expiresAt > now(),
		createdAt: link.createdAt.toISOString(),
		expiresAt: link.expiresAt.toISOString(),
	};
}

export async function handleRevokeCalendarLink(
	{ auth }: CalendarLinkCall,
	{ store }: CalendarLinkDeps,
): Promise<{ revoked: boolean }> {
	return { revoked: await store.remove(requireVerified(auth)) };
}
