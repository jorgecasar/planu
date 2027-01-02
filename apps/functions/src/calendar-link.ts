import { createHash, randomBytes } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import type { CallerAuth } from "./admin-guard.js";
import { requireLiveAccount } from "./reserve-username.js";
import { dailyWindow, requireVerified } from "./share-link.js";

// A calendar app keeps polling one URL, so the link outlives a share link.
const LINK_TTL_MS = 365 * 86_400_000;
const CREATIONS_PER_DAY = 30;
const TOKEN_BYTES = 32;
// TOKEN_BYTES in unpadded base64url; change both together.
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export const isCalendarToken = (value: unknown): value is string =>
	typeof value === "string" && TOKEN_FORMAT.test(value);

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
	/** Marks the owner's latest revocation; `save` refuses once it moves. */
	revocation(ownerUid: string): Promise<number>;
	/**
	 * Replaces any previous link of the owner, atomically; false, writing
	 * nothing, when the owner revoked since `revocation` was read.
	 */
	save(record: CalendarLinkRecord, revocation: number): Promise<boolean>;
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

/** A verified token outlives its account, so Auth is asked too. */
async function requireLiveVerified(
	auth: CallerAuth | undefined,
): Promise<string> {
	const uid = requireVerified(auth);
	await requireLiveAccount(uid);
	return uid;
}

/**
 * The account may be deleted, and swept, before the link is written: asking
 * again afterwards leaves no link behind for it.
 */
async function removeIfAccountDied(
	uid: string,
	store: CalendarLinkStore,
): Promise<void> {
	try {
		await requireLiveAccount(uid);
	} catch (error) {
		await store.remove(uid);
		throw error;
	}
}

/** Creates or replaces the link; the token is returned once, never logged. */
export async function handleCreateCalendarLink(
	{ auth }: CalendarLinkCall,
	{ store, now }: CalendarLinkDeps,
): Promise<{ token: string; expiresAt: string }> {
	const uid = requireVerified(auth);
	// Read first, so that a revocation at any later point refuses the write.
	const revocation = await store.revocation(uid);
	await requireLiveAccount(uid);
	const createdAt = now();
	await reserveCreation(uid, createdAt, store);
	const token = randomBytes(TOKEN_BYTES).toString("base64url");
	const expiresAt = new Date(createdAt.getTime() + LINK_TTL_MS);
	const tokenHash = createHash("sha256").update(token).digest("hex");
	const record = { ownerUid: uid, tokenHash, createdAt, expiresAt };
	if (!(await store.save(record, revocation))) {
		throw new HttpsError("aborted", "The link was revoked meanwhile");
	}
	await removeIfAccountDied(uid, store);
	// Callable responses cannot carry a Date: it would be encoded as `{}`.
	return { token, expiresAt: expiresAt.toISOString() };
}

export async function handleGetCalendarLinkStatus(
	{ auth }: CalendarLinkCall,
	{ store, now }: CalendarLinkDeps,
): Promise<{ active: boolean; createdAt?: string; expiresAt?: string }> {
	const link = await store.find(await requireLiveVerified(auth));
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
	return { revoked: await store.remove(await requireLiveVerified(auth)) };
}
