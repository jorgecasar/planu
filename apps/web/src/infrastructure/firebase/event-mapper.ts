import { type DocumentData, Timestamp } from "firebase/firestore";
import { eventSchema, type StoredEvent } from "../../domain/event.js";
import { readableEventFields } from "../../domain/readable-event.js";

const asDate = (value: unknown) =>
	value instanceof Timestamp ? value.toDate() : null;

/** Anything that is not a list goes through untouched, for the schema to reject. */
const mapList = (value: unknown, map: (item: unknown) => unknown) =>
	Array.isArray(value) ? value.map(map) : value;

const asShift = (value: unknown) => {
	if (typeof value !== "object" || value === null) return value;
	const shift = value as DocumentData;
	return {
		...shift,
		startDate: asDate(shift["startDate"]),
		endDate: asDate(shift["endDate"]),
	};
};

/** The share link functions write `reader`: the domain calls it `viewer`. */
const asRoles = (value: unknown) =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? Object.fromEntries(
				Object.entries(value).map(([uid, role]) => [
					uid,
					role === "reader" ? "viewer" : role,
				]),
			)
		: value;

/**
 * Converts a Firestore document into an event, validating it.
 *
 * The rules already enforce types, but the client shouldn't trust that a
 * document complies: the ones inherited from the prototype never went
 * through them. Without validation, a numeric `description` would blow up
 * `.toLowerCase()` inside a card's `render()`, and Lit doesn't catch that: it
 * broke the whole listing, not a single card.
 *
 * An optional field that doesn't fit is ignored and the rest of the plan is
 * read. Returns `null` when a required one doesn't, and the caller discards
 * the document.
 */
export function toStoredEvent(
	document: DocumentData & { id: string },
): StoredEvent | null {
	const { fields, ignored } = readableEventFields({
		title: document["title"],
		description: document["description"],
		location: document["location"],
		imageUrl: document["imageUrl"],
		coverFocus: document["coverFocus"],
		infoUrl: document["infoUrl"],
		userId: document["userId"],
		updatedBy: document["updatedBy"],
		memberIds: document["memberIds"],
		roles: asRoles(document["roles"]),
		startDate: asDate(document["startDate"]),
		endDate: asDate(document["endDate"]),
		createdAt: asDate(document["createdAt"]),
		tags: document["tags"],
		// Without listing the key, an event saved with an hour always read back
		// as all-day: `allDay` was missing from the object reaching
		// `safeParse`, and `z.boolean().default(true)` filled the gap. The
		// implicit migration — documents predating this feature, with no
		// field — keeps working the same way: `document["allDay"]` is
		// `undefined` for them, and the same `default(true)` decides all-day.
		allDay: document["allDay"],
		isPublic: document["isPublic"],
		kind: document["kind"],
		plannedAt: asDate(document["plannedAt"]),
		plannedDurationMin: document["plannedDurationMin"],
		timeZone: document["timeZone"],
		shifts: mapList(document["shifts"], asShift),
		closedDays: mapList(document["closedDays"], asDate),
	});
	const parsed = eventSchema().safeParse(fields);

	if (!parsed.success) {
		console.warn("Evento descartado por no validar:", document["id"]);
		return null;
	}
	if (ignored.length > 0) {
		console.warn("Campos ignorados por no validar:", document["id"], ignored);
	}

	return { ...parsed.data, id: document["id"] };
}
