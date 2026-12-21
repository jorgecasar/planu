import type { DocData, Migration } from "./types.js";

/**
 * The end a timed event with only a start gets (#786): the same value as
 * `DEFAULT_TIMED_DURATION_MS` in `apps/web/src/domain/event-period.ts`, not
 * the two hours `effective-end.ts` assumes on read (ADR 0033).
 */
const TIMED_DURATION_MS = 60 * 60 * 1000;

const isDate = (value: unknown): value is Date =>
	value instanceof Date && !Number.isNaN(value.getTime());

/**
 * The end an `events` document should get, or `null` when it needs none.
 *
 * Stored shape (`firestore.rules`, `event-mapper.ts`): `startDate` and
 * `endDate` are timestamps, absent or `null`; `allDay` is a boolean or absent,
 * and absent means all-day (the client's `default(true)`). Only a document
 * with a valid start and no end gets one:
 * - all-day: the same instant as the start, i.e. the same day;
 * - timed: one hour after the start.
 */
export function endFor(data: DocData): Date | null {
	const start = data["startDate"];
	const end = data["endDate"];
	if (!isDate(start) || (end !== undefined && end !== null)) {
		return null;
	}
	return data["allDay"] === false
		? new Date(start.getTime() + TIMED_DURATION_MS)
		: new Date(start.getTime());
}

/**
 * #786: an event never has only a start. Completes `endDate` on the events
 * saved before that rule. Only writes `endDate`; `allDay` is left as it is.
 */
const completeEventEnd: Migration = {
	id: "0001-complete-event-end",
	description: "Events with a start and no end get one (#786)",
	async up(ctx) {
		for await (const doc of ctx.scan("events")) {
			const end = endFor(doc.data);
			if (end) {
				await ctx.update(doc.path, { endDate: end });
			}
		}
	},
	async down(ctx) {
		await ctx.restoreBackups();
	},
};

export default completeEventEnd;
