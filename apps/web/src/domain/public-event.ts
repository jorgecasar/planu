import type { StoredEvent } from "./event.js";
import { toZonedIso } from "./event-time-zone.js";
import { toInputDate } from "./format-dates.js";
import type { Shift } from "./opening-hours.js";
import { planTimeZone } from "./shown-time-zone.js";

/**
 * What leaves the app for an agent. An allow list, so a field added to the
 * model stays private until someone names it here.
 */
export const PUBLIC_EVENT_FIELDS = [
	"id",
	"title",
	"description",
	"location",
	"startDate",
	"endDate",
	"allDay",
	"kind",
	"plannedAt",
	"plannedDurationMin",
	"infoUrl",
	"tags",
	"timeZone",
	"shifts",
	"closedDays",
] as const;

/**
 * Held back on purpose: uids, roles and `imageUrl`, whose token grants access.
 * A test keeps both lists covering the whole schema.
 */
export const EXCLUDED_EVENT_FIELDS = [
	"userId",
	"updatedBy",
	"memberIds",
	"roles",
	"createdAt",
	"imageUrl",
	"coverFocus",
	"isPublic",
] as const;

type PublicField = (typeof PUBLIC_EVENT_FIELDS)[number];

/** The lookbehind starts a match only where a run starts: no quadratic retries. */
const EMAIL =
	/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+/gu;

type DateWriter = (date: Date) => string;

/** Instants are written in the plan's zone when it has one (ADR 0049). */
function timedWriter(event: StoredEvent): DateWriter {
	const zone = planTimeZone(event);
	return zone ? (date) => toZonedIso(date, zone) : (date) => date.toISOString();
}

/**
 * All-day dates are local days: in UTC they could read as the day before.
 * A planned visit time is an instant even on an all-day plan.
 */
function fieldWriter(event: StoredEvent, field: PublicField): DateWriter {
	if (event.allDay && field !== "plannedAt") return toInputDate;
	return timedWriter(event);
}

/** Free text is written by people, so addresses are masked there too. */
function publicValue(value: unknown, writeDate: DateWriter): unknown {
	if (typeof value === "string") return value.replace(EMAIL, "[email]");
	if (value instanceof Date) return writeDate(value);
	if (Array.isArray(value)) {
		return value.map((item) => publicValue(item, writeDate));
	}
	return value;
}

const publicShift = ({
	startDate,
	endDate,
	weekdays,
	opens,
	closes,
}: Shift) => ({
	startDate: toInputDate(startDate),
	endDate: toInputDate(endDate),
	weekdays: [...weekdays],
	opens,
	closes,
});

/** Opening hours are whole days (ADR 0041), even on a timed plan. */
function publicField(event: StoredEvent, field: PublicField): unknown {
	if (field === "shifts") {
		return event.shifts?.length ? event.shifts.map(publicShift) : undefined;
	}
	if (field === "closedDays") {
		return event.closedDays?.length
			? event.closedDays.map(toInputDate)
			: undefined;
	}
	return publicValue(event[field], fieldWriter(event, field));
}

export function toPublicEvent(event: StoredEvent): Record<string, unknown> {
	return Object.fromEntries(
		PUBLIC_EVENT_FIELDS.map(
			(field) => [field, publicField(event, field)] as const,
		).filter(([, value]) => value !== undefined),
	);
}
