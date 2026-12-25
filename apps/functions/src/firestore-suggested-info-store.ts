import { Timestamp } from "firebase-admin/firestore";
import type { SuggestEventInfoDeps } from "./suggest-event-info.js";
import type { SuggestedInfo } from "./suggested-info.js";

/** The slice of the admin `Firestore` these stores use. */
interface Firestore {
	collection(path: string): {
		doc(id: string): {
			get(): Promise<{
				exists: boolean;
				data(): Record<string, unknown> | undefined;
			}>;
			set(data: Record<string, unknown>): Promise<unknown>;
		};
	};
}

/** The admin SDK reads dates back as `Timestamp`. */
const toDate = (value: unknown) =>
	value instanceof Timestamp ? value.toDate() : value;

async function readDocument(firestore: Firestore, path: string, id: string) {
	const snapshot = await firestore.collection(path).doc(id).get();
	return snapshot.exists ? snapshot.data() : undefined;
}

/** Read-only view of `events/{eventId}`, over the admin SDK. */
export function createFirestoreEventStore(
	firestore: Firestore,
): SuggestEventInfoDeps["events"] {
	return {
		async get(eventId) {
			const data = await readDocument(firestore, "events", eventId);
			if (!data) return undefined;
			const endDate = toDate(data["endDate"]);
			return { ...data, endDate: endDate instanceof Date ? endDate : null };
		},
	};
}

/**
 * The shared `suggestedInfo/{infoUrlKey}` cache (ADR 0035). Only the server
 * writes it, with documents already parsed against the contract.
 */
export function createFirestoreSuggestedInfoStore(
	firestore: Firestore,
): SuggestEventInfoDeps["cache"] {
	return {
		async get(key) {
			const data = await readDocument(firestore, "suggestedInfo", key);
			if (!data) return undefined;
			return {
				...data,
				updatedAt: toDate(data["updatedAt"]),
				expiresAt: toDate(data["expiresAt"]),
			} as SuggestedInfo;
		},
		async set(info) {
			await firestore
				.collection("suggestedInfo")
				.doc(info.infoUrlKey)
				.set({ ...info });
		},
	};
}
