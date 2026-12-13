/**
 * Per-user write quota (ADR 0020, HU-543).
 *
 * `userQuotas/{uid}` counts the events an account holds. The counter moves in
 * the same batch as the event it counts, and `firestore.rules` refuses any
 * other way of moving it, so a count cannot be reset or skipped.
 */

export const USER_QUOTAS_COLLECTION = "userQuotas";

/**
 * Provisional cap on the events one account may hold. The rules keep their own
 * copy (`maxEvents()` in firestore.rules): change both together. Only used to
 * tell the user why a save was refused; the rules are what enforce it.
 */
export const MAX_EVENTS_PER_USER = 500;
