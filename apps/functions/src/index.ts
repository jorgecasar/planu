import { createHash } from "node:crypto";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import {
	type DocumentReference,
	type Firestore,
	GrpcStatus,
	getFirestore,
} from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { getRemoteConfig } from "firebase-admin/remote-config";
import { getStorage } from "firebase-admin/storage";
import { logger } from "firebase-functions";
import { defineSecret } from "firebase-functions/params";
import {
	onDocumentCreated,
	onDocumentWritten,
} from "firebase-functions/v2/firestore";
import { onCall, onRequest } from "firebase-functions/v2/https";
import { onUserDeleted } from "firebase-functions/v2/identity";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { handleAdminAiUsage } from "./admin-ai-usage.js";
import { handleAdminListPremium } from "./admin-list-premium.js";
import { handleAdminSetPremium } from "./admin-set-premium.js";
import { handleCalendarFeed, SECURITY_HEADERS } from "./calendar-feed.js";
import {
	type CalendarLinkDeps,
	handleCreateCalendarLink,
	handleGetCalendarLinkStatus,
	handleRevokeCalendarLink,
} from "./calendar-link.js";
import { isEventTooOld } from "./event-age.js";
import {
	createFirestoreAuditStore,
	createFirestoreUsageReader,
} from "./firestore-admin-stores.js";
import { createFirestoreCalendarFeedDeps } from "./firestore-calendar-feed-store.js";
import { createFirestoreCalendarLinkStore } from "./firestore-calendar-link-store.js";
import { createChangeNoticeStore } from "./firestore-change-notice-store.js";
import { createFirestoreInviteStore } from "./firestore-invite-store.js";
import {
	createFirestoreScheduleDeps,
	listDueSends,
	transactionScope,
} from "./firestore-schedule-store.js";
import { createFirestoreShareLinkStore } from "./firestore-share-link-store.js";
import { createFirestoreSuggestedInfoStore } from "./firestore-suggested-info-store.js";
import { createFirestoreUsageStore } from "./firestore-usage-store.js";
import { createFirestoreUsernameStore } from "./firestore-username-store.js";
import { createVertexGemini } from "./gemini-vertex.js";
import { handleCloudAiRequest } from "./generate-with-cloud-ai.js";
import { handleGetReport } from "./get-report.js";
import { handleInviteByUsername } from "./invite-by-username.js";
import { logDeletedUser } from "./log-deleted-user.js";
import { handleEventChanged } from "./notify-event-changed.js";
import { handleEventDeleted } from "./notify-event-deleted.js";
import {
	handleInvitationCreated,
	type NotifyInvitationDeps,
} from "./notify-invitation.js";
import { nodePageTransport, resolveHost } from "./page-transport-node.js";
import { handleReadPageRequest } from "./read-page.js";
import { FUNCTIONS_REGION } from "./region.js";
import { createRemoteConfigModelSource } from "./remote-config-model.js";
import { updateReportOutcomes } from "./report-outcomes.js";
import { handleReportProblem } from "./report-problem.js";
import { handleReserveUsername } from "./reserve-username.js";
import {
	handleEventWritten,
	handleReminderWritten,
	handleSettingsWritten,
} from "./schedule-sends.js";
import { handleSendAlerts } from "./send-alerts.js";
import { handleSenderName } from "./sender-name.js";
import {
	handleCreateShareLink,
	handleGetShareLinkStatus,
	handlePreviewShareLink,
	handleRedeemShareLink,
	handleRevokeShareLink,
	type ShareLinkDeps,
} from "./share-link.js";
import { shrinkInlineImage } from "./shrink-image.js";
import { handleSuggestEventInfo } from "./suggest-event-info.js";
import { generateSuggestedInfo } from "./suggest-info-ai.js";
import { sweepDirectory } from "./sweep-directory.js";
import { sweepOwnedData } from "./sweep-owned-data.js";
import { sweepReferences } from "./sweep-references.js";

const app = getApps().length > 0 ? getApp() : initializeApp();

/** Write access to the issues of the private reports repository (ADR 0048). */
const githubReportsToken = defineSecret("GITHUB_REPORTS_TOKEN");

/**
 * Runs when an Auth account is deleted: records a hash of the uid, sweeps the events and
 * images that account owned, then what it left in other people's data (its
 * membership, invitations and email offers), then its profile and directory
 * entries.
 *
 * `retry` is on: a sweep that throws is run again, and every step is
 * idempotent, so a failure halfway does not leave data behind for good.
 */
export const onAccountDeleted = onUserDeleted(
	{
		region: FUNCTIONS_REGION,
		retry: true,
		secrets: [githubReportsToken],
	},
	async (event) => {
		const { uid } = event.data;
		logDeletedUser(uid, (message, data) => {
			logger.info(message, data);
		});
		// The database is called `planu`, not `(default)`.
		const firestore = getFirestore(app, "planu");
		// A failed sweep of what the account owned (e.g. GitHub down) still fails
		// the function, but must not keep the rest of its data from being swept.
		try {
			await sweepOwnedData(uid, {
				firestore,
				bucket: getStorage(app).bucket(),
				token: githubReportsToken.value(),
				fetch,
			});
		} finally {
			// Before the directory sweep: it reads the directory to find old emails.
			await sweepReferences(uid, { firestore, email: event.data.email });
			await sweepDirectory(uid, { firestore });
		}
	},
);

/** A person's devices, and how to reach and forget them. */
const pushDeps = (firestore: Firestore) => ({
	listPushTokens: async (uid: string) =>
		(
			await firestore.collection("pushTokens").where("userId", "==", uid).get()
		).docs
			.map((doc) => doc.get("token"))
			.filter((value): value is string => typeof value === "string"),
	messaging: getMessaging(app),
	deletePushToken: async (token: string) => {
		const stale = await firestore
			.collection("pushTokens")
			.where("token", "==", token)
			.get();
		await Promise.all(stale.docs.map((doc) => doc.ref.delete()));
	},
});

/** What a notice needs to reach a person: their settings and devices. */
const noticeDeps = (firestore: Firestore) => ({
	getSettings: async (uid: string) =>
		(await firestore.collection("notificationSettings").doc(uid).get()).data(),
	...pushDeps(firestore),
});

const NOTICES_PER_WINDOW = 3;
const NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Notice limit per sender and invitee, in the server-only `rateLimits`. Each
 * notice renews the expiry, so no 24 h window ever holds more than the cap.
 */
const noticeReserve =
	(firestore: Firestore) => (invitedBy: string, inviteeUid: string) => {
		// Hashing the JSON pair keeps distinct pairs apart and uids out of ids.
		const pair = JSON.stringify([invitedBy, inviteeUid]);
		const now = new Date();
		return createFirestoreShareLinkStore(firestore).reserve(
			`inviteNotice_${createHash("sha256").update(pair).digest("hex")}`,
			NOTICES_PER_WINDOW,
			new Date(now.getTime() + NOTICE_WINDOW_MS),
			now,
		);
	};

/**
 * Sends a generic push to the invitee when an invitation is created (HU-895),
 * only if they opted in and have a registered device. Email-only offers
 * (`eventInvitesByEmail`) have no account yet, so nobody to notify.
 */
export const onInvitationCreated = onDocumentCreated(
	{
		region: FUNCTIONS_REGION,
		database: "planu",
		document: "eventInvites/{inviteId}",
	},
	async (event) => {
		const firestore = getFirestore(app, "planu");
		const deps: NotifyInvitationDeps = {
			...noticeDeps(firestore),
			reserveNotice: noticeReserve(firestore),
		};
		const outcome = await handleInvitationCreated(
			event.data?.data(),
			deps,
			event.params.inviteId,
		);
		logger.info("Invitation notice", { outcome });
	},
);

/** A document deleted meanwhile is left deleted: `update` never creates. */
const updateSenderName = async (
	ref: DocumentReference,
	invitedByName: string,
): Promise<void> => {
	try {
		await ref.update({ invitedByName });
	} catch (error) {
		if ((error as { code?: unknown }).code !== GrpcStatus.NOT_FOUND) {
			throw error;
		}
	}
};

/** Aligns the sender name of a written invitation or offer (HU-1498). */
const senderNameTrigger = (document: string) =>
	onDocumentWritten(
		{ region: FUNCTIONS_REGION, database: "planu", document },
		async (event) => {
			const after = event.data?.after;
			if (!after) return;
			await handleSenderName(after.data(), {
				getDisplayName: async (uid) =>
					(await getAuth(app).getUser(uid)).displayName,
				setSenderName: (name) => updateSenderName(after.ref, name),
			});
		},
	);

export const onInvitationSenderName = senderNameTrigger("eventInvites/{id}");
export const onEmailInvitationSenderName = senderNameTrigger(
	"eventInvitesByEmail/{id}",
);

/**
 * HU-1089: recalculate alerts retry on failure, but give up on events older
 * than the fixed limit instead of failing for ever. A recent event lets its
 * failure propagate so the platform retries it; an old one is logged and
 * abandoned.
 */
const withRetryLimit =
	<T extends { time?: unknown }>(handler: (event: T) => Promise<unknown>) =>
	async (event: T): Promise<void> => {
		const time = event.time;
		if (typeof time === "string" && isEventTooOld(time, new Date())) {
			logger.warn(
				"Skipped alert recalculation: event older than the retry limit",
				{
					time,
				},
			);
			return;
		}
		await handler(event);
	};

/** Recalculates a person's next alert when their reminder changes (HU-1048). */
export const onEventReminderWritten = onDocumentWritten(
	{
		region: FUNCTIONS_REGION,
		database: "planu",
		document: "eventReminders/{reminderId}",
		retry: true,
	},
	withRetryLimit(async (event) => {
		const data = event.data?.after.data() ?? event.data?.before.data();
		const eventId: unknown = data?.["eventId"];
		const userId: unknown = data?.["userId"];
		if (typeof eventId !== "string" || typeof userId !== "string") return;
		// The document id is what the rules tie to the signed-in person.
		if (event.params.reminderId !== `${eventId}_${userId}`) return;
		await transactionScope(getFirestore(app, "planu"))((deps) =>
			handleReminderWritten(eventId, userId, deps),
		);
	}),
);

/**
 * Recalculates everyone's next alert when an event is written (HU-1048), and
 * tells the other members when it was deleted (HU-1337) or when its dates or
 * place changed (HU-1316).
 */
export const onEventWritten = onDocumentWritten(
	{
		region: FUNCTIONS_REGION,
		database: "planu",
		document: "events/{eventId}",
		retry: true,
	},
	withRetryLimit(async (event) => {
		const firestore = getFirestore(app, "planu");
		await handleEventWritten(
			event.params.eventId,
			createFirestoreScheduleDeps(firestore),
			transactionScope(firestore),
		);
		const { before, after } = event.data ?? {};
		if (!before?.exists) return;
		const now = () => new Date();
		const deps = { ...noticeDeps(firestore), now };
		if (!after?.exists) {
			const outcome = await handleEventDeleted(before.data(), deps);
			logger.info("Deleted plan notice", { outcome });
			return;
		}
		const outcome = await handleEventChanged(
			event.params.eventId,
			before.data(),
			after.data(),
			{ ...deps, ...createChangeNoticeStore(firestore, now) },
		);
		logger.info("Changed plan notice", { outcome });
	}),
);

/** Recalculates a person's next alerts when their settings change (HU-1062). */
export const onNotificationSettingsWritten = onDocumentWritten(
	{
		region: FUNCTIONS_REGION,
		database: "planu",
		document: "notificationSettings/{userId}",
		retry: true,
	},
	withRetryLimit(async (event) => {
		const firestore = getFirestore(app, "planu");
		await handleSettingsWritten(
			event.params.userId,
			createFirestoreScheduleDeps(firestore),
			transactionScope(firestore),
		);
	}),
);

/**
 * Sends the due alerts (HU-1020). No `retry`: it breaks the deploy, and what was
 * claimed is never sent again anyway.
 */
export const sendDueAlerts = onSchedule(
	{ region: FUNCTIONS_REGION, schedule: "*/15 * * * *" },
	async () => {
		const firestore = getFirestore(app, "planu");
		await handleSendAlerts({
			...pushDeps(firestore),
			listDueSends: (now) => listDueSends(firestore, now),
			inScope: transactionScope(firestore),
			logError: (message, error) => logger.error(message, error),
			now: () => new Date(),
		});
	},
);

/**
 * One Remote Config source per instance: the template is cached and refreshed
 * at most every 5 minutes (ADR 0026).
 */
const modelSource = createRemoteConfigModelSource({
	template: getRemoteConfig(app).initServerTemplate(),
});

/** Vertex AI through Application Default Credentials: no API key. */
const vertexGemini = () =>
	createVertexGemini({
		project: process.env["GCLOUD_PROJECT"] ?? "planu-app",
	});

/**
 * Cloud AI, the last resort: the web app calls it only when the device has no
 * built-in model and the account is premium (ADR 0003, 0021). App Check is
 * enforced; the premium claim, the input and the per-user daily cap are
 * checked in `generateWithCloudAi`. Vertex AI in the same EU region, through
 * Application Default Credentials: no API key.
 */
export const generateWithCloudAi = onCall(
	// 512 MiB: decoding an image up to 40 megapixels (ADR 0028) needs room.
	{ region: FUNCTIONS_REGION, enforceAppCheck: true, memory: "512MiB" },
	(request) =>
		handleCloudAiRequest(request, {
			gemini: vertexGemini(),
			usage: createFirestoreUsageStore(getFirestore(app, "planu")),
			models: modelSource,
			shrinkImage: shrinkInlineImage,
		}),
);

/**
 * Reads a web page the user wants to turn into a plan (issue #778): the
 * server fetches it so the browser need not (CORS) and so the SSRF checks
 * cannot be skipped. Returns text only; the client runs its text-to-event
 * generator on it. Sign-in and App Check required; per-user limits apply.
 */
export const readPageFromUrl = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true, timeoutSeconds: 30 },
	(request) =>
		handleReadPageRequest(request, {
			resolve: resolveHost,
			transport: nodePageTransport,
			usage: createFirestoreUsageStore(getFirestore(app, "planu")),
			models: modelSource,
		}),
);

/**
 * Suggested links of a public event's `infoUrl` (ADR 0035). App Check
 * enforced; premium, membership and the AI quota are checked by the handlers.
 */
export const suggestEventInfo = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true, timeoutSeconds: 30 },
	(request) => {
		const firestore = getFirestore(app, "planu");
		return handleSuggestEventInfo(request, {
			...createFirestoreSuggestedInfoStore(firestore),
			generate: (infoRequest) =>
				generateSuggestedInfo(infoRequest, {
					gemini: vertexGemini(),
					usage: createFirestoreUsageStore(firestore),
					models: modelSource,
					resolve: resolveHost,
					transport: nodePageTransport,
				}),
		});
	},
);

const shareLinkDeps = (): ShareLinkDeps => ({
	store: createFirestoreShareLinkStore(getFirestore(app, "planu")),
	now: () => new Date(),
});

/**
 * Activates or regenerates the share link of an event. App Check enforced;
 * ownership and the daily limit are checked in `handleCreateShareLink`.
 */
export const createShareLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleCreateShareLink(request, shareLinkDeps()),
);

/** Tells the owner whether the event has an active link, never its hash. */
export const getShareLinkStatus = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleGetShareLinkStatus(request, shareLinkDeps()),
);

/** Lets the owner disable the event's share link; members are untouched. */
export const revokeShareLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleRevokeShareLink(request, shareLinkDeps()),
);

/**
 * Title, dates and owner name for someone without an account. No sign-in: App
 * Check, the link token and a per-link rate limit guard it.
 */
export const previewShareLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handlePreviewShareLink(request, shareLinkDeps()),
);

/**
 * A verified account holding a live link joins the event as reader. Members
 * keep their role; whoever was removed or left is not let back in.
 */
export const redeemShareLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleRedeemShareLink(request, shareLinkDeps()),
);

const calendarLinkDeps = (): CalendarLinkDeps => ({
	store: createFirestoreCalendarLinkStore(getFirestore(app, "planu")),
	now: () => new Date(),
});

/**
 * Creates or replaces the caller's secret calendar link (ADR 0050). App Check
 * enforced; verification and the daily limit are checked in the handler.
 */
export const createCalendarLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleCreateCalendarLink(request, calendarLinkDeps()),
);

/** Tells the caller whether they have an active link, never its hash. */
export const getCalendarLinkStatus = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleGetCalendarLinkStatus(request, calendarLinkDeps()),
);

/** Deletes the caller's calendar link: the old secret stops working at once. */
export const revokeCalendarLink = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) => handleRevokeCalendarLink(request, calendarLinkDeps()),
);

/**
 * Serves the calendar behind a secret link (ADR 0052). Public HTTP, as a
 * calendar app cannot sign in. The URL holds the secret: never log it.
 */
export const calendarFeed = onRequest(
	{ region: FUNCTIONS_REGION, maxInstances: 10 },
	async (request, response) => {
		response.set(SECURITY_HEADERS);
		if (request.method !== "GET" && request.method !== "HEAD") {
			response.set("allow", "GET, HEAD").status(405).end();
			return;
		}
		try {
			const result = await handleCalendarFeed(
				{ token: request.query["token"] },
				createFirestoreCalendarFeedDeps(getFirestore(app, "planu")),
			);
			response.set(result.headers).status(result.status).send(result.body);
		} catch (error) {
			logger.error("Calendar feed failed", { error: String(error) });
			response.status(500).end();
		}
	},
);

/**
 * Claims a unique username (HU-1128). App Check enforced; verification, the
 * name rules, the live account and the daily limit are checked in
 * `handleReserveUsername`.
 */
export const reserveUsername = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleReserveUsername(request, {
			store: createFirestoreUsernameStore(getFirestore(app, "planu")),
			now: new Date(),
		}),
);

/**
 * Invites someone to an event by username (HU-1281). App Check enforced;
 * verification, the live account, the daily limit and ownership are checked in
 * `handleInviteByUsername` and its store.
 */
export const inviteByUsername = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleInviteByUsername(request, {
			store: createFirestoreInviteStore(getFirestore(app, "planu")),
			now: new Date(),
		}),
);

/**
 * Sends a problem or an idea to a private GitHub repository (HU-1352). App
 * Check enforced; verification, the input and the daily limits are checked in
 * `handleReportProblem`.
 */
export const reportProblem = onCall(
	{
		region: FUNCTIONS_REGION,
		enforceAppCheck: true,
		secrets: [githubReportsToken],
	},
	(request) =>
		handleReportProblem(request, {
			store: createFirestoreShareLinkStore(getFirestore(app, "planu")),
			token: githubReportsToken.value(),
			fetch,
			now: new Date(),
			firestore: getFirestore(app, "planu"),
		}),
);

/**
 * Once a day, closes the reports whose private issue was closed and deletes
 * them twelve months later (HU-1359, ADR 0053). The long timeout is for the
 * GitHub calls, made one by one.
 */
export const closeReports = onSchedule(
	{
		region: FUNCTIONS_REGION,
		schedule: "every 24 hours",
		secrets: [githubReportsToken],
		timeoutSeconds: 540,
	},
	() =>
		updateReportOutcomes({
			firestore: getFirestore(app, "planu"),
			token: githubReportsToken.value(),
			fetch,
			now: new Date(),
		}),
);

/** Claims of an account as they are NOW, not as the token says (ADR 0025). */
const currentClaims = async (uid: string) =>
	(await getAuth(app).getUser(uid)).customClaims ?? undefined;

/**
 * Grants or revokes `premium` by email (ADR 0025). App Check enforced; the
 * `admin` claim, the input and the audit record are handled in
 * `handleAdminSetPremium`. The email is never logged.
 */
export const adminSetPremium = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleAdminSetPremium(request, {
			accounts: {
				async getUserByEmail(email) {
					try {
						const user = await getAuth(app).getUserByEmail(email);
						return { uid: user.uid, customClaims: user.customClaims };
					} catch (error) {
						if ((error as { code?: string }).code === "auth/user-not-found") {
							return undefined;
						}
						throw error;
					}
				},
				getClaims: currentClaims,
				setClaims: (uid, claims) =>
					getAuth(app).setCustomUserClaims(uid, claims),
			},
			audit: createFirestoreAuditStore(getFirestore(app, "planu")),
		}),
);

/** Per-user AI usage and estimated cost for administrators (ADR 0025). */
export const adminAiUsage = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleAdminAiUsage(request, {
			usage: createFirestoreUsageReader(getFirestore(app, "planu")),
			getClaims: currentClaims,
		}),
);

/**
 * Reads one report, comment included (HU-1506). App Check enforced; only its
 * sender or an admin gets it, which `handleGetReport` checks.
 */
export const getReport = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleGetReport(request, {
			firestore: getFirestore(app, "planu"),
			getClaims: currentClaims,
		}),
);

/**
 * Lists the accounts that are premium, for the panel's revoke list (ADR 0025).
 * A read, not audited; it logs only the count.
 */
export const adminListPremium = onCall(
	{ region: FUNCTIONS_REGION, enforceAppCheck: true },
	(request) =>
		handleAdminListPremium(request, {
			accounts: {
				async listPage(pageToken, pageSize) {
					const page = await getAuth(app).listUsers(pageSize, pageToken);
					return {
						users: page.users.map((u) => ({
							uid: u.uid,
							email: u.email,
							displayName: u.displayName,
							lastSignInTime: u.metadata.lastSignInTime,
							customClaims: u.customClaims,
						})),
						nextPageToken: page.pageToken,
					};
				},
			},
			getClaims: currentClaims,
		}),
);
