import type { StoredEvent } from "../../domain/event.js";

/**
 * What leaves the app for an agent. An allow list, so a field added to the
 * model stays private until someone names it here: no uids (`userId`,
 * `memberIds`, `roles`) and no `imageUrl`, whose token grants access.
 */
const PUBLIC_FIELDS = [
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
] as const;

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+/gu;

/** An all-day date is a local day: in UTC it could read as the day before. */
function localDay(date: Date): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Free text is written by people, so addresses are masked there too. */
function publicValue(value: unknown, allDay: boolean): unknown {
	if (typeof value === "string") return value.replace(EMAIL, "[email]");
	if (value instanceof Date) {
		return allDay ? localDay(value) : value.toISOString();
	}
	if (Array.isArray(value)) {
		return value.map((item) => publicValue(item, allDay));
	}
	return value;
}

export function toPublicEvent(event: StoredEvent): Record<string, unknown> {
	return Object.fromEntries(
		PUBLIC_FIELDS.filter((field) => event[field] !== undefined).map((field) => [
			field,
			publicValue(event[field], event.allDay),
		]),
	);
}
