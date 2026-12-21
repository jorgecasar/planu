import completeEventEnd from "./0001-complete-event-end.js";
import type { Migration } from "./types.js";

/**
 * Every migration, in id order (ADR 0033). A file that is not listed here is
 * never run; `index.test.ts` checks that none is forgotten.
 */
export const migrations: readonly Migration[] = [completeEventEnd];
