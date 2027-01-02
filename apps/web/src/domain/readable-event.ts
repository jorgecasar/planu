import type { z } from "zod";
import { eventSchema } from "./event.js";
import { MAX_CLOSED_DAYS, MAX_SHIFTS, shiftSchema } from "./opening-hours.js";

/** An unreadable value here still makes the whole plan unreadable. */
const REQUIRED_FIELDS = new Set(["title", "userId", "memberIds", "roles"]);

type Fields = Record<string, unknown>;

/** The readable entries of a list; anything else is left for the field check. */
const keepEntries = (
	value: unknown,
	isReadable: (entry: unknown) => boolean,
	max: number,
) => (Array.isArray(value) ? value.filter(isReadable).slice(0, max) : value);

const withReadableEntries = (fields: Fields): Fields => ({
	...fields,
	shifts: keepEntries(
		fields["shifts"],
		(shift) => shiftSchema.safeParse(shift).success,
		MAX_SHIFTS,
	),
	closedDays: keepEntries(
		fields["closedDays"],
		(day) => day instanceof Date,
		MAX_CLOSED_DAYS,
	),
});

const withReadableFields = (fields: Fields): Fields => {
	const shape: Record<string, z.ZodType | undefined> = eventSchema().shape;
	return Object.fromEntries(
		Object.entries(fields).filter(
			([key, value]) =>
				REQUIRED_FIELDS.has(key) || shape[key]?.safeParse(value).success,
		),
	);
};

/** An end before the start is dropped: the start is the one kept. */
const withOrderedDates = (fields: Fields): Fields => {
	const { startDate, endDate } = fields;
	const inverted =
		startDate instanceof Date && endDate instanceof Date && endDate < startDate;
	return inverted ? { ...fields, endDate: null } : fields;
};

/** The names of the fields that lost all or part of their value. */
const changedFields = (before: Fields, after: Fields): string[] =>
	Object.keys(before).filter((key) => {
		const value = before[key];
		const kept = after[key];
		return Array.isArray(value) && Array.isArray(kept)
			? value.length !== kept.length
			: value !== kept;
	});

/**
 * What can be read of a stored plan: optional values that don't fit the event
 * schema are left out, so they don't hide the rest of the plan. Only for
 * reading: what is about to be saved goes through the strict schema.
 */
export const readableEventFields = (stored: Fields) => {
	const fields = withOrderedDates(
		withReadableFields(withReadableEntries(stored)),
	);
	return { fields, ignored: changedFields(stored, fields) };
};
