import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";

export interface CallerAuth {
	uid: string;
	token: Record<string, unknown>;
}

/** Reads the account's CURRENT custom claims (not the ones in the token). */
export type ClaimsLookup = (
	uid: string,
) => Promise<Record<string, unknown> | undefined>;

/**
 * The admin guard (ADR 0025). The token must carry `admin === true` AND the
 * account must still have it now: a token lives up to an hour, so without the
 * second check a revoked admin would keep the panel for that long.
 * Returns the caller's uid.
 */
export async function requireAdmin(
	auth: CallerAuth | undefined,
	currentClaims: ClaimsLookup,
): Promise<string> {
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");
	if (auth.token["admin"] !== true) {
		throw new HttpsError("permission-denied", "Administrators only");
	}
	const live = await currentClaims(auth.uid);
	if (live?.["admin"] !== true) {
		throw new HttpsError("permission-denied", "Administrators only");
	}
	return auth.uid;
}

/** 12 hex chars of SHA-256: tells records apart, useless to find a person. */
export function shortHash(value: string): string {
	return createHash("sha256").update(value).digest("hex").slice(0, 12);
}
