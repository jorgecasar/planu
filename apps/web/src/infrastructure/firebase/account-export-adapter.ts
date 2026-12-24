/**
 * `AccountExportPort` adapter (HU-447): reads what the person can read about
 * themselves with the queries the rules allow; the domain shapes the file.
 *
 * `NotificationSettingsPort` (HU-825) lives here too: the export reads the same
 * document, and the cap on files coupled to Firebase leaves no room for one more.
 */

import type { Firestore } from "firebase/firestore";
import {
	collection,
	doc,
	getDoc,
	getDocs,
	query,
	serverTimestamp,
	setDoc,
	where,
} from "firebase/firestore";
import type { AccountExportPort } from "../../application/ports/account-export.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type {
	ExportInviteSource,
	PublicCard,
} from "../../domain/account-export.js";
import { appConnectivity } from "../../domain/connectivity.js";
import {
	notificationSettingsSchema,
	parseNotificationSettings,
} from "../../domain/notification-settings.js";
import { boundedWrite } from "../bounded-write.js";
import {
	DIRECTORY_COLLECTION,
	emailHash,
	PENDING_INVITES_BY_EMAIL_COLLECTION,
	PROFILES_COLLECTION,
} from "../firestore-schema/user-directory.js";

type Data = Record<string, unknown> | undefined;

const settingsRef = (firestore: Firestore, uid: string) =>
	doc(firestore, "notificationSettings", uid);

export function createNotificationSettingsAdapter(
	firestore: Firestore,
	online: () => boolean = () => appConnectivity().online(),
	graceMs = 4000,
): NotificationSettingsPort {
	return {
		async load(uid) {
			const data = (await getDoc(settingsRef(firestore, uid))).data();
			return parseNotificationSettings(
				data && { ...data, updatedAt: data["updatedAt"]?.toDate() ?? null },
			);
		},
		async save(uid, settings) {
			const write = setDoc(settingsRef(firestore, uid), {
				...notificationSettingsSchema.parse(settings),
				updatedAt: serverTimestamp(),
			});
			await boundedWrite(write, online, graceMs);
		},
	};
}

const card = (data: Data): PublicCard | null =>
	data
		? {
				displayName: String(data["displayName"] ?? ""),
				photoURL: String(data["photoURL"] ?? ""),
			}
		: null;

const invite = (id: string, data: Data): ExportInviteSource => ({
	id,
	eventId: String(data?.["eventId"] ?? ""),
	role: String(data?.["role"] ?? ""),
});

export function createAccountExportAdapter(
	firestore: Firestore,
	currentEmail: () => string | null,
): AccountExportPort {
	const listWhere = async (path: string, field: string, value: string) =>
		(
			await getDocs(
				query(collection(firestore, path), where(field, "==", value)),
			)
		).docs;

	return {
		async read(uid) {
			const email = currentEmail();
			const hash = email ? await emailHash(email) : null;
			const offers = PENDING_INVITES_BY_EMAIL_COLLECTION;
			const [
				profile,
				directory,
				events,
				sent,
				sentOffers,
				received,
				offered,
				settings,
			] = await Promise.all([
				getDoc(doc(firestore, PROFILES_COLLECTION, uid)),
				hash ? getDoc(doc(firestore, DIRECTORY_COLLECTION, hash)) : null,
				getDocs(
					query(
						collection(firestore, "events"),
						where("memberIds", "array-contains", uid),
					),
				),
				listWhere("eventInvites", "invitedBy", uid),
				listWhere(offers, "invitedBy", uid),
				listWhere("eventInvites", "inviteeUid", uid),
				hash ? listWhere(offers, "emailHash", hash) : [],
				getDoc(settingsRef(firestore, uid)),
			]);
			const profileCard = card(profile.data());

			return {
				uid,
				email,
				displayName: profileCard?.displayName ?? null,
				profile: profileCard,
				directoryEntry: card(directory?.data()),
				events: events.docs.map((d) => {
					const data = d.data();
					const isOwner = data["userId"] === uid;
					// Someone else's event is read to count the membership, never kept.
					return { id: d.id, isOwner, fields: isOwner ? data : {} };
				}),
				sentInvites: [...sent, ...sentOffers].map((d) =>
					invite(d.id, d.data()),
				),
				receivedInvites: [...received, ...offered].map((d) =>
					invite(d.id, d.data()),
				),
				notificationSettings: settings.data() ?? null,
			};
		},
	};
}
