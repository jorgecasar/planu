/**
 * `aiUsage/{autoId}`: one document per cloud generation (ADR 0021). Clients
 * may only create them; `firestore.rules` denies read, update and delete.
 */
export const AI_USAGE_COLLECTION = "aiUsage";
