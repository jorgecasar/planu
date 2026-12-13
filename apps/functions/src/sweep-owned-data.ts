import type { Firestore } from "firebase-admin/firestore";

/** The one thing the sweep needs from a Storage bucket. */
export interface SweepBucket {
	deleteFiles(options: { prefix: string; force: boolean }): Promise<unknown>;
}

export interface SweepDeps {
	readonly firestore: Firestore;
	readonly bucket: SweepBucket;
}

/**
 * Deletes what a deleted account left behind that it owned: its events, its
 * write counter (and anonymises its AI usage records) and
 * everything under `events/{uid}/` in Storage. It reads at the moment it runs,
 * so what was written after the client listed its data is swept too, and a
 * second run on a clean account finds nothing and does nothing.
 */
export async function sweepOwnedData(
	uid: string,
	{ firestore, bucket }: SweepDeps,
): Promise<void> {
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
	// AI usage records (ADR 0021) are anonymised, not deleted: the totals that
	// size the service stay, but they stop identifying the account. Once
	// rewritten they no longer match the query, so a rerun finds nothing.
	const usage = await firestore
		.collection("aiUsage")
		.where("userId", "==", uid)
		.get();
	const anonymised = Promise.all(
		usage.docs.map((record) =>
			writer.update(record.ref, { userId: "deleted" }),
		),
	);
	await writer.close();
	await Promise.all([deletions, counter, anonymised]);

	// The trailing slash keeps `events/ab/` out of the sweep of `events/a/`.
	await bucket.deleteFiles({ prefix: `events/${uid}/`, force: true });
}
