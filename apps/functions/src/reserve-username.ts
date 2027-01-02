import { getAuth, type UserRecord } from "firebase-admin/auth";
import { HttpsError } from "firebase-functions/v2/https";
import {
	dailyWindow,
	requireVerified,
	type ShareLinkCall,
	type ShareLinkStore,
} from "./share-link.js";
import { validateUsername } from "./username.js";

const ATTEMPTS_PER_DAY = 5;
const QUARANTINE_MS = 90 * 86_400_000;

/** What is known about a name that was claimed at some point. */
export interface UsernameRecord {
	ownerUid: string | null;
	releasedAt: Date | null;
	releasedBy: string | null;
}

export type ClaimOutcome = "claimed" | "unchanged" | "taken";

export interface UsernameStore extends Pick<ShareLinkStore, "reserve"> {
	/** Reads, applies `decideClaim` and writes in ONE atomic operation. */
	claim(uid: string, username: string, now: Date): Promise<ClaimOutcome>;
}

export interface ReserveUsernameDeps {
	store: UsernameStore;
	now: Date;
}

/**
 * A released name stays blocked for the whole wait, except for its former
 * owner when it is the last name they left.
 */
function decideReleased(
	releasedAt: Date,
	releasedByCaller: boolean,
	now: Date,
	lastReleasedAt: Date | undefined,
): ClaimOutcome {
	if (now.getTime() - releasedAt.getTime() >= QUARANTINE_MS) return "claimed";
	const isLastLeft =
		releasedByCaller &&
		lastReleasedAt !== undefined &&
		releasedAt.getTime() >= lastReleasedAt.getTime();
	return isLastLeft ? "claimed" : "taken";
}

export function decideClaim(
	existing: UsernameRecord | undefined,
	uid: string,
	now: Date,
	lastReleasedAt?: Date,
): ClaimOutcome {
	if (!existing) return "claimed";
	const { ownerUid, releasedAt, releasedBy } = existing;
	if (releasedAt) {
		return decideReleased(releasedAt, releasedBy === uid, now, lastReleasedAt);
	}
	return ownerUid === uid ? "unchanged" : "taken";
}

function parseUsername(data: unknown): string {
	const value = (data as { username?: unknown } | null | undefined)?.username;
	const result =
		typeof value === "string" ? validateUsername(value) : undefined;
	if (!result?.ok) {
		throw new HttpsError("invalid-argument", "A valid username is required");
	}
	return result.username;
}

async function spendAttempt(
	uid: string,
	{ store, now }: ReserveUsernameDeps,
): Promise<void> {
	const { day, dayEnd } = dailyWindow(now);
	const key = `username_${uid}_${day}`;
	if (!(await store.reserve(key, ATTEMPTS_PER_DAY, dayEnd))) {
		throw new HttpsError("resource-exhausted", "Daily attempt limit reached");
	}
}

/**
 * The token outlives the account: ask Auth whether it still exists and is
 * enabled. Any other Auth failure propagates.
 */
export async function requireLiveAccount(uid: string): Promise<UserRecord> {
	let user: UserRecord;
	try {
		user = await getAuth().getUser(uid);
	} catch (error) {
		if ((error as { code?: string }).code !== "auth/user-not-found") {
			throw error;
		}
		throw new HttpsError("unauthenticated", "This account no longer exists");
	}
	if (user.disabled) {
		throw new HttpsError("permission-denied", "This account is disabled");
	}
	return user;
}

/**
 * Claims a username. An invalid name or a dead account is refused before
 * spending an attempt.
 */
export async function handleReserveUsername(
	{ auth, data }: ShareLinkCall,
	deps: ReserveUsernameDeps,
): Promise<{ username: string }> {
	const uid = requireVerified(auth);
	const username = parseUsername(data);
	await requireLiveAccount(uid);
	await spendAttempt(uid, deps);
	if ((await deps.store.claim(uid, username, deps.now)) === "taken") {
		throw new HttpsError("already-exists", "That username is not available");
	}
	return { username };
}
