import { createHash, randomBytes } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import type { CallerAuth } from "./admin-guard.js";

const DAY_MS = 86_400_000;
const LINK_TTL_MS = 30 * DAY_MS;
const CREATIONS_PER_DAY = 30;

/** What is stored for a link: the token itself never is, only its hash. */
export interface ShareLinkRecord {
	eventId: string;
	ownerUid: string;
	tokenHash: string;
	createdAt: Date;
	expiresAt: Date;
}

export interface ShareLinkStore {
	getEventOwner(eventId: string): Promise<unknown>;
	/** Atomically counts one use of `key`; false when `cap` is already spent. */
	reserve(key: string, cap: number, expiresAt: Date): Promise<boolean>;
	/** Replaces any previous link of the event. */
	save(record: ShareLinkRecord): Promise<void>;
	find(
		eventId: string,
	): Promise<Pick<ShareLinkRecord, "createdAt" | "expiresAt"> | undefined>;
	/** Deletes the event's link; false when there was none. */
	remove(eventId: string): Promise<boolean>;
}

export interface ShareLinkDeps {
	store: ShareLinkStore;
	now: () => Date;
}

export interface ShareLinkCall {
	auth?: CallerAuth | undefined;
	data: unknown;
}

function requireVerified(auth: CallerAuth | undefined): string {
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");
	if (auth.token["email_verified"] !== true) {
		throw new HttpsError("permission-denied", "Verified accounts only");
	}
	return auth.uid;
}

function parseEventId(data: unknown): string {
	const id = (data as { eventId?: unknown } | null | undefined)?.eventId;
	if (typeof id !== "string" || id.trim() === "" || id.includes("/")) {
		throw new HttpsError("invalid-argument", "A valid eventId is required");
	}
	return id;
}

/** One error for a missing and a foreign event, so ids cannot be probed. */
async function requireOwnedEvent(
	{ auth, data }: ShareLinkCall,
	store: ShareLinkStore,
): Promise<{ uid: string; eventId: string }> {
	const uid = requireVerified(auth);
	const eventId = parseEventId(data);
	if ((await store.getEventOwner(eventId)) !== uid) {
		throw new HttpsError("permission-denied", "Event not available");
	}
	return { uid, eventId };
}

/** The window is the UTC calendar day. */
async function reserveCreation(
	uid: string,
	now: Date,
	store: ShareLinkStore,
): Promise<void> {
	const day = now.toISOString().slice(0, 10);
	const dayEnd = new Date(Date.parse(day) + DAY_MS);
	const key = `shareLink_${uid}_${day}`;
	if (!(await store.reserve(key, CREATIONS_PER_DAY, dayEnd))) {
		throw new HttpsError("resource-exhausted", "Daily link limit reached");
	}
}

/** Creates or regenerates the link; the token is returned once, never logged. */
export async function handleCreateShareLink(
	call: ShareLinkCall,
	{ store, now }: ShareLinkDeps,
): Promise<{ token: string; expiresAt: string }> {
	const { uid, eventId } = await requireOwnedEvent(call, store);
	const createdAt = now();
	await reserveCreation(uid, createdAt, store);
	const token = randomBytes(32).toString("base64url");
	const expiresAt = new Date(createdAt.getTime() + LINK_TTL_MS);
	await store.save({
		eventId,
		ownerUid: uid,
		tokenHash: createHash("sha256").update(token).digest("hex"),
		createdAt,
		expiresAt,
	});
	// Callable responses cannot carry a Date: it would be encoded as `{}`.
	return { token, expiresAt: expiresAt.toISOString() };
}

export async function handleGetShareLinkStatus(
	call: ShareLinkCall,
	{ store, now }: ShareLinkDeps,
): Promise<{ active: boolean; createdAt?: string; expiresAt?: string }> {
	const { eventId } = await requireOwnedEvent(call, store);
	const link = await store.find(eventId);
	if (!link) return { active: false };
	return {
		active: link.expiresAt > now(),
		createdAt: link.createdAt.toISOString(),
		expiresAt: link.expiresAt.toISOString(),
	};
}

/** Disables the link only: whoever already joined the event keeps access. */
export async function handleRevokeShareLink(
	call: ShareLinkCall,
	{ store }: ShareLinkDeps,
): Promise<{ revoked: boolean }> {
	const { eventId } = await requireOwnedEvent(call, store);
	return { revoked: await store.remove(eventId) };
}
