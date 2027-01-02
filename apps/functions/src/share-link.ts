import { createHash, randomBytes } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import type { CallerAuth } from "./admin-guard.js";

const DAY_MS = 86_400_000;
const LINK_TTL_MS = 30 * DAY_MS;
const CREATIONS_PER_DAY = 30;
const REDEEMS_PER_DAY = 5;
const PREVIEWS_PER_MINUTE = 3;
const MINUTE_MS = 60_000;
const MAX_TOKEN_LENGTH = 128;

/** What someone holding the link, with no account, may see (ADR 0038). */
export interface PublicSnapshot {
	title?: string;
	startsAt?: string;
	endsAt?: string;
	ownerName?: string;
}

/** What is stored for a link: the token itself never is, only its hash. */
export interface ShareLinkRecord extends PublicSnapshot {
	eventId: string;
	ownerUid: string;
	tokenHash: string;
	createdAt: Date;
	expiresAt: Date;
}

/** The role a link grants to someone who was not a member yet. */
export const LINK_ROLE = "reader";

/**
 * What joining through a link did: the caller's role, or why they cannot
 * join. `removed` covers both being removed and having left (ADR 0015).
 */
export type JoinOutcome =
	{ role: string } | "missing-event" | "removed" | "full" | "limit";

/** A usage counter: at most `cap` uses of `key`. */
export interface Quota {
	key: string;
	cap: number;
	expiresAt: Date;
}

export interface ShareLinkStore {
	getEventOwner(eventId: string): Promise<unknown>;
	/** Title and dates only; never description or location. */
	getEventSummary(eventId: string): Promise<Omit<PublicSnapshot, "ownerName">>;
	/**
	 * Atomically counts one use of `key`; false when `cap` is already spent.
	 * With `now`, a counter expired by then starts again.
	 */
	reserve(
		key: string,
		cap: number,
		expiresAt: Date,
		now?: Date,
	): Promise<boolean>;
	/** Replaces any previous link of the event. */
	save(record: ShareLinkRecord): Promise<void>;
	find(eventId: string): Promise<ShareLinkRecord | undefined>;
	/** Deletes the event's link; false when there was none. */
	remove(eventId: string): Promise<boolean>;
	/**
	 * Atomically adds `uid` as `LINK_ROLE`; members keep their role. Spends one
	 * use of `quota` in the same step; a refusal writes nothing.
	 */
	join(eventId: string, uid: string, quota: Quota): Promise<JoinOutcome>;
}

export interface ShareLinkDeps {
	store: ShareLinkStore;
	now: () => Date;
}

export interface ShareLinkCall {
	auth?: CallerAuth | undefined;
	data: unknown;
}

export function requireVerified(auth: CallerAuth | undefined): string {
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
export function dailyWindow(now: Date): { day: string; dayEnd: Date } {
	const day = now.toISOString().slice(0, 10);
	return { day, dayEnd: new Date(Date.parse(day) + DAY_MS) };
}

async function reserveCreation(
	uid: string,
	now: Date,
	store: ShareLinkStore,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const key = `shareLink_${uid}_${day}`;
	if (!(await store.reserve(key, CREATIONS_PER_DAY, dayEnd))) {
		throw new HttpsError("resource-exhausted", "Daily link limit reached");
	}
}

const sha256 = (value: string): string =>
	createHash("sha256").update(value).digest("hex");

/** The display name of the account's token; never its email. */
function publicName(auth: CallerAuth | undefined): { ownerName?: string } {
	const name = auth?.token["name"];
	return typeof name === "string" && name !== "" ? { ownerName: name } : {};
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
		...(await store.getEventSummary(eventId)),
		...publicName(call.auth),
		eventId,
		ownerUid: uid,
		tokenHash: sha256(token),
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

function parseToken(data: unknown): string {
	const token = (data as { token?: unknown } | null | undefined)?.token;
	if (
		typeof token !== "string" ||
		token === "" ||
		token.length > MAX_TOKEN_LENGTH
	) {
		throw new HttpsError("invalid-argument", "A valid token is required");
	}
	return token;
}

/** One error for unknown, wrong, revoked and expired, so none can be probed. */
async function requireLiveLink(
	data: unknown,
	{ store, now }: ShareLinkDeps,
): Promise<ShareLinkRecord> {
	const eventId = parseEventId(data);
	const tokenHash = sha256(parseToken(data));
	const link = await store.find(eventId);
	if (!link || link.tokenHash !== tokenHash || link.expiresAt <= now()) {
		throw new HttpsError("not-found", "Link not available");
	}
	return link;
}

/** Fixed one-minute window per link, keyed by the token hash. */
async function reservePreview(
	tokenHash: string,
	{ store, now }: ShareLinkDeps,
): Promise<void> {
	const minute = Math.floor(now().getTime() / MINUTE_MS);
	const windowEnd = new Date((minute + 1) * MINUTE_MS);
	const key = `shareLinkPreview_${tokenHash}_${minute}`;
	if (!(await store.reserve(key, PREVIEWS_PER_MINUTE, windowEnd))) {
		throw new HttpsError("resource-exhausted", "Too many previews");
	}
}

/** No account needed: holding a live token is the only credential. */
export async function handlePreviewShareLink(
	{ data }: ShareLinkCall,
	deps: ShareLinkDeps,
): Promise<{ [K in keyof PublicSnapshot]-?: string | null }> {
	const link = await requireLiveLink(data, deps);
	await reservePreview(link.tokenHash, deps);
	// Listed one by one: the record also holds the owner's uid.
	return {
		title: link.title ?? null,
		startsAt: link.startsAt ?? null,
		endsAt: link.endsAt ?? null,
		ownerName: link.ownerName ?? null,
	};
}

/** Keyed by a hash of the account, as ADR 0038 asks. */
function redeemQuota(uid: string, now: Date): Quota {
	const { day, dayEnd } = dailyWindow(now);
	const key = `shareLinkRedeem_${sha256(uid)}_${day}`;
	return { key, cap: REDEEMS_PER_DAY, expiresAt: dayEnd };
}

/**
 * A verified account holding a live link joins the event. A missing event
 * answers like a dead link, so neither can be told apart.
 */
export async function handleRedeemShareLink(
	{ auth, data }: ShareLinkCall,
	deps: ShareLinkDeps,
): Promise<{ role: string }> {
	const uid = requireVerified(auth);
	const link = await requireLiveLink(data, deps);
	const quota = redeemQuota(uid, deps.now());
	const outcome = await deps.store.join(link.eventId, uid, quota);
	if (outcome === "missing-event") {
		throw new HttpsError("not-found", "Link not available");
	}
	if (outcome === "removed") {
		throw new HttpsError("permission-denied", "Member not available");
	}
	if (outcome === "full") {
		throw new HttpsError("resource-exhausted", "Event is full");
	}
	if (outcome === "limit") {
		throw new HttpsError("resource-exhausted", "Daily redeem limit reached");
	}
	return { role: outcome.role };
}
