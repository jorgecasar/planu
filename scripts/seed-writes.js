/**
 * Builds the writes the seed commits together: `firestore.rules` only accepts
 * an event if the same commit moves `userQuotas/{uid}` by one and names it
 * (ADR 0020).
 */
const DOCUMENTS = "projects/demo-planu/databases/planu/documents";

const eventName = (eventId) => `${DOCUMENTS}/events/${eventId}`;

function quotaWrite(uid, events, lastEventId) {
	return {
		update: {
			document: {
				name: `${DOCUMENTS}/userQuotas/${uid}`,
				fields: {
					events: { integerValue: String(events) },
					lastEventId: { stringValue: lastEventId },
				},
			},
		},
	};
}

const text = (stringValue) => ({ stringValue });
const list = (values) => ({ arrayValue: { values: values.map(text) } });
const date = (iso) =>
	iso === null ? { nullValue: null } : { timestampValue: iso };

/** The document a seed creates, owned and signed by `uid`, with no guests. */
export function buildSeedEventFields(uid, data) {
	return {
		title: text(data.title),
		description: text(data.description),
		location: text(data.location),
		imageUrl: text(data.imageUrl),
		userId: text(uid),
		updatedBy: text(uid),
		memberIds: list([uid]),
		roles: { mapValue: { fields: {} } },
		tags: list(data.tags),
		allDay: { booleanValue: data.allDay },
		startDate: date(data.startDate),
		endDate: date(data.endDate),
		createdAt: date(data.createdAt),
	};
}

export function createEventWrites(uid, event, previousQuota) {
	const document = { name: eventName(event.id), fields: event.fields };
	const events = (previousQuota?.events ?? 0) + 1;
	return [{ update: { document } }, quotaWrite(uid, events, event.id)];
}

export function deleteEventWrites(uid, eventId, previousQuota) {
	const events = (previousQuota?.events ?? 0) - 1;
	return [
		{ delete: { name: eventName(eventId) } },
		quotaWrite(uid, events, eventId),
	];
}
