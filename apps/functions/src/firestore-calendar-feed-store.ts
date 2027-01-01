import {
	type DocumentData,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import type { CalendarFeedDeps, FeedPlan } from "./calendar-feed.js";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";
import { requireLiveAccount } from "./reserve-username.js";

// Bounds the cost of one read.
const MAX_PLANS = 1000;

/** Only what ends up in the calendar is read. */
const FIELDS = [
	"title",
	"description",
	"location",
	"infoUrl",
	"startDate",
	"endDate",
	"allDay",
	"kind",
	"plannedAt",
	"plannedDurationMin",
	"timeZone",
];

const text = (value: unknown): string | undefined =>
	typeof value === "string" ? value : undefined;

const date = (value: unknown): Date | undefined =>
	value instanceof Timestamp ? value.toDate() : undefined;

function toFeedPlan(id: string, data: DocumentData): FeedPlan {
	const { kind, allDay, plannedDurationMin } = data;
	return {
		id,
		title: text(data["title"]) ?? "",
		description: text(data["description"]),
		location: text(data["location"]),
		infoUrl: text(data["infoUrl"]),
		startDate: date(data["startDate"]),
		endDate: date(data["endDate"]),
		plannedAt: date(data["plannedAt"]),
		timeZone: text(data["timeZone"]),
		allDay: typeof allDay === "boolean" ? allDay : undefined,
		kind: kind === "multiDay" || kind === "window" ? kind : undefined,
		plannedDurationMin:
			typeof plannedDurationMin === "number" ? plannedDurationMin : undefined,
	};
}

async function isAccountUsable(uid: string): Promise<boolean> {
	try {
		return (await requireLiveAccount(uid)).emailVerified;
	} catch (error) {
		// Deleted or disabled; any other failure propagates.
		if (error instanceof HttpsError) return false;
		throw error;
	}
}

export function createFirestoreCalendarFeedDeps(
	firestore: Firestore,
): CalendarFeedDeps {
	return {
		links: {
			async findByTokenHash(tokenHash) {
				const found = await firestore
					.collection("calendarLinks")
					.where("tokenHash", "==", tokenHash)
					.limit(1)
					.get();
				const data = found.docs[0]?.data();
				if (!data) return undefined;
				return {
					ownerUid: data["ownerUid"],
					tokenHash,
					createdAt: data["createdAt"].toDate(),
					expiresAt: data["expiresAt"].toDate(),
				};
			},
		},
		store: {
			isAccountUsable,
			async listPlans(ownerUid) {
				const plans = await firestore
					.collection("events")
					.where("memberIds", "array-contains", ownerUid)
					.select(...FIELDS)
					.limit(MAX_PLANS)
					.get();
				return plans.docs.map((doc) => toFeedPlan(doc.id, doc.data()));
			},
		},
		rateLimit: createFirestoreShareLinkStore(firestore),
		now: () => new Date(),
	};
}
