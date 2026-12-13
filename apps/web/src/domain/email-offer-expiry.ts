/**
 * How long an offer to an email with no account yet stays valid (HU-434).
 *
 * One constant, used to stamp `expiresAt` when the offer is made. The rules
 * accept anything up to this plus a day of clock slack, and a Firestore TTL
 * policy on `expiresAt` deletes it once past.
 */
export const OFFER_TTL_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When an offer made at `now` (epoch ms) stops being valid, in epoch ms. */
export function offerExpiresAt(now: number): number {
	return now + OFFER_TTL_DAYS * DAY_MS;
}

/** An offer with no date, or one that has passed, is not claimable. */
export function isOfferExpired(
	expiresAtMs: number | undefined,
	now: number,
): boolean {
	return expiresAtMs === undefined || expiresAtMs <= now;
}
