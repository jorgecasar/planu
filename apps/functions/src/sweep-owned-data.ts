import { createHash } from "node:crypto";
import {
	type BulkWriter,
	FieldValue,
	type Firestore,
	Timestamp,
} from "firebase-admin/firestore";
import { type SweepReportsDeps, sweepReports } from "./sweep-reports.js";

/** The one thing the sweep needs from a Storage bucket. */
export interface SweepBucket {
	deleteFiles(options: { prefix: string; force: boolean }): Promise<unknown>;
}

export interface SweepDeps extends SweepReportsDeps {
	readonly bucket: SweepBucket;
}

/**
 * Releases the account's usernames (HU-1130): the one it holds starts its
 * 90-day hold now, and no record keeps the uid. Returns the writes inside an
 * array so they are not awaited before the writer is closed.
 */
async function releaseUsernames(
	uid: string,
	firestore: Firestore,
	writer: BulkWriter,
): Promise<Promise<unknown>[]> {
	const usernames = firestore.collection("usernames");
	const held = await usernames.where("ownerUid", "==", uid).get();
	const released = await usernames.where("releasedBy", "==", uid).get();
	const releasedAt = Timestamp.now();
	return [
		...held.docs.map((name) =>
			writer.update(name.ref, { ownerUid: null, releasedAt }),
		),
		// Released earlier: its hold is already running, so it is not restarted.
		// Only `releasedBy` is written: someone else may claim it meanwhile.
		...released.docs.map((name) =>
			writer.update(name.ref, { releasedBy: null }),
		),
	];
}

/**
 * Deletes what a deleted account left behind that it owned: its events, its
 * write counter, its notification settings, its share links, its calendar link,
 * its push tokens,
 * its event reminders, scheduled sends and change notices (and anonymises its AI usage records),
 * releases its usernames, deletes everything under `events/{uid}/` in Storage and
 * the trail of its reports (HU-1369). It reads at the moment it runs,
 * so what was written after the client listed its data is swept too, and a
 * second run on a clean account finds nothing and does nothing.
 */
export async function sweepOwnedData(
	uid: string,
	{ bucket, ...reports }: SweepDeps,
): Promise<void> {
	const { firestore } = reports;
	// An empty uid would match nothing useful; a slash would widen the prefix.
	if (uid.length === 0 || uid.includes("/")) {
		throw new Error("sweepOwnedData needs the uid of the deleted account");
	}

	// Only by the verified uid, never by another field.
	const owned = await firestore
		.collection("events")
		.where("userId", "==", uid)
		.get();
	const writer = firestore.bulkWriter();
	// Each delete settles on its own; a failed one must fail the sweep, so the
	// trigger is retried instead of reporting success with data left behind.
	const deletions = Promise.all(
		owned.docs.map((event) => writer.delete(event.ref)),
	);
	// The write counter (ADR 0020). The rules let its owner erase it only at
	// zero, so the account's deletion removes it here, whatever it counts.
	const counter = writer.delete(firestore.collection("userQuotas").doc(uid));
	const settings = writer.delete(
		firestore.collection("notificationSettings").doc(uid),
	);
	// The secret calendar link (ADR 0050) is keyed by the uid.
	const calendarLink = writer.delete(
		firestore.collection("calendarLinks").doc(uid),
	);
	// AI usage records (ADR 0021) are anonymised, not deleted: the totals that
	// size the service stay, but they stop identifying the account. Once
	// rewritten they no longer match the query, so a rerun finds nothing. An id
	// that carries the uid (legacy records) would still identify the account,
	// so such a record is rewritten under a new id: a hash of the old one, so a
	// rerun after a crash between the write and the delete converges.
	const usage = await firestore
		.collection("aiUsage")
		.where("userId", "==", uid)
		.get();
	const anonymised = Promise.all(
		usage.docs.map((record) => {
			if (!record.id.includes(uid)) {
				return writer.update(record.ref, { userId: "deleted" });
			}
			const renamed = firestore
				.collection("aiUsage")
				.doc(createHash("sha256").update(record.id).digest("hex").slice(0, 20));
			return Promise.all([
				writer.set(renamed, { ...record.data(), userId: "deleted" }),
				writer.delete(record.ref),
			]);
		}),
	);
	// The per-day cap counters (`aiQuota`) are only useful to their owner.
	const quotas = await firestore
		.collection("aiQuota")
		.where("userId", "==", uid)
		.get();
	const quotaDeletions = Promise.all(
		quotas.docs.map((quota) => writer.delete(quota.ref)),
	);
	// Share links (ADR 0038), by owner: also those whose event is already gone.
	const links = await firestore
		.collection("eventShareLinks")
		.where("ownerUid", "==", uid)
		.get();
	const linkDeletions = Promise.all(
		links.docs.map((shareLink) => writer.delete(shareLink.ref)),
	);
	// Push tokens (HU-893): a device must stop receiving the account's notices.
	const tokens = await firestore
		.collection("pushTokens")
		.where("userId", "==", uid)
		.get();
	const tokenDeletions = Promise.all(
		tokens.docs.map((token) => writer.delete(token.ref)),
	);
	// Its alerts on any event, its own or someone else's (HU-1049).
	const alerts = await Promise.all(
		["eventReminders", "scheduledSends", "eventChangeNotices"].map((name) =>
			firestore.collection(name).where("userId", "==", uid).get(),
		),
	);
	const alertDeletions = Promise.all(
		alerts
			.flatMap((query) => query.docs)
			.map((alert) => writer.delete(alert.ref)),
	);
	// Admin audit records (ADR 0025): anonymised like the usage records. As
	// the target the account loses its uid and the hash of its email; as the
	// actor (a deleted admin) only the uid. Once rewritten they stop matching.
	const asTarget = await firestore
		.collection("adminAudit")
		.where("targetUid", "==", uid)
		.get();
	const asActor = await firestore
		.collection("adminAudit")
		.where("actorUid", "==", uid)
		.get();
	const audits = Promise.all([
		...asTarget.docs.map((record) =>
			writer.update(record.ref, {
				targetUid: "deleted",
				// Records written before 2026-12-14 still carry the hash.
				targetEmailHash: FieldValue.delete(),
			}),
		),
		...asActor.docs.map((record) =>
			writer.update(record.ref, { actorUid: "deleted" }),
		),
	]);
	const usernameReleases = await releaseUsernames(uid, firestore, writer);
	await writer.close();
	await Promise.all([
		deletions,
		counter,
		settings,
		calendarLink,
		anonymised,
		quotaDeletions,
		linkDeletions,
		tokenDeletions,
		alertDeletions,
		audits,
		...usernameReleases,
	]);

	// The trailing slash keeps `events/ab/` out of the sweep of `events/a/`.
	await bucket.deleteFiles({ prefix: `events/${uid}/`, force: true });
	// Last: GitHub being down must not keep the data above from being deleted.
	await sweepReports(uid, reports);
}
