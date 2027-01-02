/**
 * Per-user write quota (ADR 0020, HU-543).
 *
 * `userQuotas/{uid}` counts the events an account holds. The counter moves in
 * the same batch as the event it counts, and `firestore.rules` refuses any
 * other way of moving it, so a count cannot be reset or skipped.
 */

export const USER_QUOTAS_COLLECTION = "userQuotas";
