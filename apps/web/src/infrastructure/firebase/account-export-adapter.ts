/**
 * `AccountExportPort` adapter (HU-447): reads what the person can read about
 * themselves with the queries the rules allow; the domain shapes the file.
 *
 * `NotificationSettingsPort` (HU-825) lives here too: the export reads the same
 * document, and the cap on files coupled to Firebase leaves no room for one more.
 * The same cap puts `PushRegistrationPort` (HU-901), `EventReminderPort`
 * (HU-1015) and `EventAttendancePort` (HU-1323) here.
 */

import type { FirebaseApp } from "firebase/app";
import type { DocumentData, Firestore } from "firebase/firestore";
import {
	collection,
	deleteDoc,
	doc,
	getDoc,
	getDocs,
	onSnapshot,
	query,
	serverTimestamp,
	setDoc,
	where,
} from "firebase/firestore";
import type { AccountExportPort } from "../../application/ports/account-export.js";
import type { EventAttendancePort } from "../../application/ports/event-attendance.js";
import type { EventReminderPort } from "../../application/ports/event-reminder.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { PushRegistrationPort } from "../../application/ports/push-registration.js";
import type { SharingPort } from "../../application/ports/sharing.js";
import type {
	AccountExportSource,
	ExportInviteSource,
	ExportOwnDocument,
	ExportReportSource,
	PublicCard,
	ShareLinkDates,
} from "../../domain/account-export.js";
import { appConnectivity } from "../../domain/connectivity.js";
import {
	eventAttendanceInputSchema,
	eventAttendanceSchema,
} from "../../domain/event-attendance.js";
import {
	eventReminderSchema,
	parseEventReminder,
} from "../../domain/event-reminder.js";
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
			// The server computes alert hours in this zone (HU-1015).
			const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
			const write = setDoc(settingsRef(firestore, uid), {
				...notificationSettingsSchema.parse({ ...settings, timeZone }),
				updatedAt: serverTimestamp(),
			});
			await boundedWrite(write, online, graceMs);
		},
	};
}

const reminderRef = (firestore: Firestore, eventId: string, uid: string) =>
	doc(firestore, "eventReminders", `${eventId}_${uid}`);

export function createEventReminderAdapter(
	firestore: Firestore,
	online: () => boolean = () => appConnectivity().online(),
	graceMs = 4000,
): EventReminderPort {
	return {
		async load(eventId, uid) {
			const ref = reminderRef(firestore, eventId, uid);
			return parseEventReminder((await getDoc(ref)).data());
		},
		async save(eventId, uid, reminder) {
			const { notify, notifyLeadMin } = eventReminderSchema.parse(reminder);
			const write = setDoc(reminderRef(firestore, eventId, uid), {
				eventId,
				userId: uid,
				notify,
				// Firestore rejects `undefined` values.
				...(notifyLeadMin === undefined ? {} : { notifyLeadMin }),
			});
			await boundedWrite(write, online, graceMs);
		},
		async delete(eventId, uid) {
			const write = deleteDoc(reminderRef(firestore, eventId, uid));
			await boundedWrite(write, online, graceMs);
		},
	};
}

const attendanceRef = (firestore: Firestore, eventId: string, uid: string) =>
	doc(firestore, "eventAttendance", `${eventId}_${uid}`);

const toAttendance = (data: DocumentData) =>
	eventAttendanceSchema.parse({
		...data,
		updatedAt: data["updatedAt"]?.toDate() ?? null,
	});

/** A stored answer that does not parse reaches `onError`, never dropped. */
function observeAttendance(
	firestore: Firestore,
	...[eventId, onChange, onError]: Parameters<EventAttendancePort["observe"]>
): () => void {
	// The rules only allow listing with a filter on one `eventId`.
	const answers = query(
		collection(firestore, "eventAttendance"),
		where("eventId", "==", eventId),
	);
	return onSnapshot(
		answers,
		(snapshot) => {
			try {
				onChange(snapshot.docs.map((d) => toAttendance(d.data())));
			} catch (error) {
				onError(error as Error);
			}
		},
		onError,
	);
}

export function createEventAttendanceAdapter(
	firestore: Firestore,
	online: () => boolean = () => appConnectivity().online(),
	graceMs = 4000,
): EventAttendancePort {
	return {
		observe: (...args) => observeAttendance(firestore, ...args),
		async save(eventId, uid, attendance) {
			const { answer, guests } = eventAttendanceInputSchema.parse(attendance);
			const write = setDoc(attendanceRef(firestore, eventId, uid), {
				eventId,
				userId: uid,
				answer,
				// The whole document is replaced, so a no drops earlier companions.
				...(answer === "yes" && guests > 0 ? { guests } : {}),
				updatedAt: serverTimestamp(),
			});
			await boundedWrite(write, online, graceMs);
		},
		async delete(eventId, uid) {
			const write = deleteDoc(attendanceRef(firestore, eventId, uid));
			await boundedWrite(write, online, graceMs);
		},
	};
}

/**
 * One `get` of `{eventId}_{uid}` per event, missing ones skipped: the rules deny
 * listing reminders, and only the person's own answer is wanted.
 */
async function readOwnDocuments(
	firestore: Firestore,
	path: "eventReminders" | "eventAttendance",
	eventIds: string[],
	uid: string,
): Promise<ExportOwnDocument[]> {
	const found = await Promise.all(
		eventIds.map(async (eventId) => {
			const id = `${eventId}_${uid}`;
			const data = (await getDoc(doc(firestore, path, id))).data();
			return data ? { id, data } : null;
		}),
	);
	return found.filter((document) => document !== null);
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

/** A sent report as stored; old ones have no `comment`. */
const report = (data: DocumentData): ExportReportSource => ({
	issueNumber: Number(data["issueNumber"]),
	date: data["date"].toDate(),
	type: String(data["type"] ?? ""),
	status: String(data["status"] ?? ""),
	comment: String(data["comment"] ?? ""),
});

type LinkStatus = SharingPort["getShareLinkStatus"];

/** One status call per owned event: clients cannot read the links themselves. */
async function readShareLinks(
	eventIds: string[],
	status: LinkStatus,
): Promise<ShareLinkDates[]> {
	const links = await Promise.all(
		eventIds.map(async (eventId) => {
			const { createdAt, expiresAt } = await status(eventId);
			return createdAt && expiresAt
				? {
						eventId,
						createdAt: new Date(createdAt),
						expiresAt: new Date(expiresAt),
					}
				: null;
		}),
	);
	return links.filter((link) => link !== null);
}

type ShareLinksRead = Pick<
	AccountExportSource,
	"shareLinks" | "shareLinksReadError"
>;

/** The status call needs the backend: without it the rest is still exported. */
async function tryReadShareLinks(
	eventIds: string[],
	status: LinkStatus | undefined,
): Promise<ShareLinksRead> {
	if (!status) return { shareLinks: [] };
	try {
		return { shareLinks: await readShareLinks(eventIds, status) };
	} catch (cause) {
		console.error("Could not read the share links for the export", cause);
		return { shareLinks: [], shareLinksReadError: true };
	}
}

export function createAccountExportAdapter(
	firestore: Firestore,
	currentEmail: () => string | null,
	/** Absent for an unverified account, which the function refuses. */
	linkStatus: () => LinkStatus | undefined = () => undefined,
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
				reports,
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
				// The rules only let an account list its own reports (HU-1572).
				listWhere("reports", "uid", uid),
			]);
			const profileCard = card(profile.data());
			const eventIds = events.docs.map((d) => d.id);
			const ownedIds = events.docs
				.filter((d) => d.data()["userId"] === uid)
				.map((d) => d.id);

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
				eventReminders: await readOwnDocuments(
					firestore,
					"eventReminders",
					eventIds,
					uid,
				),
				eventAttendance: await readOwnDocuments(
					firestore,
					"eventAttendance",
					eventIds,
					uid,
				),
				...(await tryReadShareLinks(ownedIds, linkStatus())),
				reports: reports.map((d) => report(d.data())),
			};
		},
	};
}

/** Where this browser remembers the document it created for an account. */
const pushDocKey = (uid: string): string => `planu:push-doc:${uid}`;

type WorkerSource = () => Promise<ServiceWorkerRegistration | undefined>;

/** The app's own worker (ADR 0030). Only deployed builds register one. */
const appWorker: WorkerSource = async () => {
	if (!import.meta.env.PROD || !("serviceWorker" in navigator))
		return undefined;
	// `ready` never settles if the registration failed: do not wait for ever.
	return Promise.race([
		navigator.serviceWorker.ready,
		new Promise<undefined>((resolve) => setTimeout(resolve, 10_000)),
	]);
};

/** `undefined` where this browser cannot receive push. */
async function deviceToken(
	app: FirebaseApp,
	vapidKey: string,
	worker: WorkerSource,
): Promise<string | undefined> {
	const { getMessaging, getToken, isSupported } = await import(
		"firebase/messaging"
	);
	if (!(await isSupported())) return undefined;
	// Without it the SDK would register Firebase's own worker.
	const serviceWorkerRegistration = await worker();
	if (!serviceWorkerRegistration) return undefined;
	return getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration });
}

/** Local to the browser: needs neither the network nor the stored document. */
async function dropSubscription(worker: WorkerSource): Promise<void> {
	try {
		const registration = await worker();
		const subscription = await registration?.pushManager?.getSubscription();
		await subscription?.unsubscribe();
	} catch (error) {
		// Reported, never thrown: sign out must go on.
		reportError(error);
	}
}

/** One `pushTokens` document per device and account. */
export function createPushRegistrationAdapter(
	app: FirebaseApp,
	firestore: Firestore,
	worker: WorkerSource = appWorker,
): PushRegistrationPort {
	const tokenRef = (id: string) => doc(firestore, "pushTokens", id);
	// Offline a write is never acknowledged: it stays queued.
	const settle = (write: Promise<void>) =>
		boundedWrite(write, () => appConnectivity().online(), 4000);

	const remove = async (uid: string) => {
		const id = localStorage.getItem(pushDocKey(uid));
		if (!id) return;
		await settle(deleteDoc(tokenRef(id)));
		localStorage.removeItem(pushDocKey(uid));
	};

	const store = async (uid: string, vapidKey: string) => {
		const token = await deviceToken(app, vapidKey, worker);
		if (!token) return;
		// The rules forbid updates, so a new document replaces the old one, which
		// the server may have deleted already: that must not block this one.
		await remove(uid).catch(() => {});
		const id = `${uid}_${crypto.randomUUID()}`;
		// Before the write: sign out must find it even while it is pending.
		localStorage.setItem(pushDocKey(uid), id);
		await settle(
			setDoc(tokenRef(id), {
				userId: uid,
				token,
				createdAt: serverTimestamp(),
			}),
		);
	};

	// Sign out must not overtake a registration that is still running.
	let last: Promise<unknown> = Promise.resolve();
	const inOrder = (task: () => Promise<void>) => {
		const run = last.then(task);
		last = run.catch(() => {});
		return run;
	};

	return {
		register: (uid, vapidKey) => inOrder(() => store(uid, vapidKey)),
		// Side by side: a slow or refused delete must not keep the subscription.
		unregister: (uid) =>
			inOrder(async () => {
				// Wait for both: a late unsubscribe would cancel the next register.
				const [, removal] = await Promise.allSettled([
					dropSubscription(worker),
					remove(uid),
				]);
				if (removal.status === "rejected") throw removal.reason;
			}),
	};
}
