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
