import { type Firestore, Timestamp } from "firebase-admin/firestore";
import type { SuggestEventInfoDeps } from "./suggest-event-info.js";
import { parseSuggestedInfo } from "./suggested-info.js";

/** The admin SDK reads dates back as `Timestamp`. */
const toDate = (value: unknown) =>
	value instanceof Timestamp ? value.toDate() : value;

/** Read-only view of `events/{eventId}`. */
function eventStore(db: Firestore): SuggestEventInfoDeps["events"] {
	return {
		async get(eventId) {
			const data = (await db.doc(`events/${eventId}`).get()).data();
			if (!data) return undefined;
			const endDate = toDate(data["endDate"]);
			return { ...data, endDate: endDate instanceof Date ? endDate : null };
		},
	};
}

/** The shared cache (ADR 0035); a document off contract counts as absent. */
function infoCache(db: Firestore): SuggestEventInfoDeps["cache"] {
	const ref = (key: string) => db.doc(`suggestedInfo/${key}`);
	return {
		async get(key) {
			const data = (await ref(key).get()).data();
			if (!data) return undefined;
			const info = parseSuggestedInfo({
				...data,
				updatedAt: toDate(data["updatedAt"]),
				expiresAt: toDate(data["expiresAt"]),
			});
			return info ?? undefined;
		},
		async set(info) {
			await ref(info.infoUrlKey).set({ ...info });
		},
	};
}

/** The stores `handleSuggestEventInfo` needs, over the `planu` database. */
export function createFirestoreSuggestedInfoStore(
	db: Firestore,
): Pick<SuggestEventInfoDeps, "events" | "cache"> {
	return { events: eventStore(db), cache: infoCache(db) };
}
