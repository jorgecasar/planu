/**
 * What a person can download about themselves (GDPR art. 15 and 20).
 *
 * Pure: it shapes what an adapter read with the person's own permissions, and
 * nothing of somebody else ends up in the file. Events are the owned ones, not
 * the shared ones; invitations keep only id, event and role. Reminders and
 * attendance answers are the person's own, so those on shared events are
 * included.
 */

export const ACCOUNT_EXPORT_FORMAT = "planu-account-export";
export const ACCOUNT_EXPORT_VERSION = 1;

/** One event as the adapter read it; `isOwner` is false for a shared one. */
export interface ExportEventSource {
	id: string;
	isOwner: boolean;
	fields: Record<string, unknown>;
}

/** An invitation as read; extra fields (the other person's) are dropped. */
export type ExportInviteSource = {
	id: string;
	eventId: string;
	role: string;
} & Record<string, unknown>;

/** One of the person's own per-event documents, as stored. */
export interface ExportOwnDocument {
	id: string;
	data: Record<string, unknown>;
}

export interface PublicCard {
	displayName: string;
	photoURL: string;
}
/** One link of an owned event. Its hash never leaves the server. */
export interface ShareLinkDates {
	eventId: string;
	createdAt: Date;
	expiresAt: Date;
}

/** A report the person sent (HU-1572). */
export interface ExportReportSource {
	issueNumber: number;
	date: Date;
	type: string;
	status: string;
	comment: string;
}

export interface ExportReport {
	issueNumber: number;
	date: string;
	type: string;
	status: string;
	comment: string;
}

export interface AccountExportSource {
	uid: string;
	email: string | null;
	displayName: string | null;
	profile: PublicCard | null;
	directoryEntry: PublicCard | null;
	events: ExportEventSource[];
	sentInvites: ExportInviteSource[];
	receivedInvites: ExportInviteSource[];
	/** As stored; null when the person never saved any. */
	notificationSettings: Record<string, unknown> | null;
	eventReminders?: ExportOwnDocument[];
	eventAttendance?: ExportOwnDocument[];
	shareLinks?: ShareLinkDates[];
	/** The links could not be read: an empty list would claim there are none. */
	shareLinksReadError?: boolean;
	reports?: ExportReportSource[];
}

export interface ExportInvite {
	id: string;
	eventId: string;
	role: string;
}

export interface AccountExport {
	format: typeof ACCOUNT_EXPORT_FORMAT;
	version: typeof ACCOUNT_EXPORT_VERSION;
	exportedAt: string;
	account: { uid: string; email: string | null; displayName: string | null };
	profile: PublicCard | null;
	directoryEntry: PublicCard | null;
	events: Array<{ id: string; data: Record<string, unknown> }>;
	invitations: { sent: ExportInvite[]; received: ExportInvite[] };
	notificationSettings: Record<string, unknown> | null;
	eventReminders: ExportOwnDocument[];
	eventAttendance: ExportOwnDocument[];
	shareLinks: Array<{ eventId: string; createdAt: string; expiresAt: string }>;
	/** Only present when `shareLinks` is empty because reading them failed. */
	shareLinksReadError?: true;
	reports: ExportReport[];
}

const ownInvite = ({
	id,
	eventId,
	role,
}: ExportInviteSource): ExportInvite => ({
	id,
	eventId,
	role,
});

/** Picks field by field, so nothing else of the source can slip into the file. */
const ownShareLink = ({ eventId, createdAt, expiresAt }: ShareLinkDates) => ({
	eventId,
	createdAt: createdAt.toISOString(),
	expiresAt: expiresAt.toISOString(),
});

const ownReport = ({
	issueNumber,
	date,
	type,
	status,
	comment,
}: ExportReportSource): ExportReport => ({
	issueNumber,
	date: date.toISOString(),
	type,
	status,
	comment,
});

export function buildAccountExport(
	source: AccountExportSource,
	now: Date,
): AccountExport {
	return {
		format: ACCOUNT_EXPORT_FORMAT,
		version: ACCOUNT_EXPORT_VERSION,
		exportedAt: now.toISOString(),
		account: {
			uid: source.uid,
			email: source.email,
			displayName: source.displayName,
		},
		profile: source.profile,
		directoryEntry: source.directoryEntry,
		events: source.events
			.filter((event) => event.isOwner)
			.map(({ id, fields }) => ({ id, data: fields })),
		invitations: {
			sent: source.sentInvites.map(ownInvite),
			received: source.receivedInvites.map(ownInvite),
		},
		notificationSettings: source.notificationSettings,
		eventReminders: source.eventReminders ?? [],
		eventAttendance: source.eventAttendance ?? [],
		shareLinks: (source.shareLinks ?? []).map(ownShareLink),
		...(source.shareLinksReadError && { shareLinksReadError: true }),
		reports: (source.reports ?? []).map(ownReport),
	};
}
