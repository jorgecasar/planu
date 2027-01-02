import {
	arrayRemove,
	collection,
	deleteField,
	doc,
	type Firestore,
	getDoc,
	getDocs,
	query,
	runTransaction,
	serverTimestamp,
	setDoc,
	Timestamp,
	where,
	writeBatch,
} from "firebase/firestore";
import type {
	CreatedEvent,
	EventRepositoryPort,
} from "../../application/ports/event-repository.js";
import type {
	PendingWrite,
	RejectedWritesController,
} from "../../application/rejected-writes.js";
import { appConnectivity } from "../../domain/connectivity.js";
import { isCentered } from "../../domain/cover-focus.js";
import type { PlanuEvent } from "../../domain/event.js";
import { boundedWrite } from "../bounded-write.js";
import {
	INVITES_COLLECTION,
	inviteId,
	inviteTombstone,
} from "../firestore-schema/invitations.js";
import { writtenBy } from "../firestore-schema/updated-by.js";
import { PENDING_INVITES_BY_EMAIL_COLLECTION } from "../firestore-schema/user-directory.js";
import { USER_QUOTAS_COLLECTION } from "../firestore-schema/user-quota.js";

/** Firestore caps a batch at 500 writes; stay well under it. */
const DELETE_BATCH_SIZE = 450;

/**
 * From `PlanuEvent` to what Firestore accepts: dates become `Timestamp`.
 * Exported so it can be unit-tested without an emulator, the way
 * `session-adapter.ts`/`analytics-adapter.ts` test their own translation
 * logic.
 */
export function toContent(values: PlanuEvent) {
	return {
		title: values.title,
		description: values.description ?? "",
		location: values.location ?? "",
		imageUrl: values.imageUrl ?? "",
		infoUrl: values.infoUrl ?? "",
		startDate: values.startDate ? Timestamp.fromDate(values.startDate) : null,
		endDate: values.endDate ? Timestamp.fromDate(values.endDate) : null,
		allDay: values.allDay,
		// Only written when set, so a merge keeps the stored one (ADR 0049).
		...(values.timeZone ? { timeZone: values.timeZone } : {}),
		// Only written when set: absent means private (ADR 0035).
		...(values.isPublic ? { isPublic: true } : {}),
		tags: values.tags,
		...focusContent(values),
		...planContent(values),
		...hoursContent(values),
	};
}

/** Opening hours (ADR 0041): an empty list is not written. */
function hoursContent({ shifts, closedDays }: PlanuEvent) {
	return {
		...(shifts?.length ? { shifts: shifts.map(shiftContent) } : {}),
		...(closedDays?.length
			? { closedDays: closedDays.map((day) => Timestamp.fromDate(day)) }
			: {}),
	};
}

function shiftContent(shift: NonNullable<PlanuEvent["shifts"]>[number]) {
	return {
		...shift,
		startDate: Timestamp.fromDate(shift.startDate),
		endDate: Timestamp.fromDate(shift.endDate),
	};
}

/** Written only off-centre: absent means centred (HU-807). */
function focusContent({ coverFocus }: PlanuEvent) {
	return coverFocus && !isCentered(coverFocus) ? { coverFocus } : {};
}

/** The plan fields (ADR 0032), each one written only when it has a value. */
function planContent({ kind, plannedAt, plannedDurationMin }: PlanuEvent) {
	return {
		...(kind ? { kind } : {}),
		...(plannedAt ? { plannedAt: Timestamp.fromDate(plannedAt) } : {}),
		...(plannedDurationMin ? { plannedDurationMin } : {}),
	};
}

/**
 * With `merge`, leaving a key out would not clear it: an update deletes every
 * optional field the event no longer has.
 */
function updateContent(values: PlanuEvent) {
	return {
		kind: deleteField(),
		plannedAt: deleteField(),
		plannedDurationMin: deleteField(),
		coverFocus: deleteField(),
		shifts: deleteField(),
		closedDays: deleteField(),
		...toContent(values),
		isPublic: values.isPublic ? true : deleteField(),
	};
}

/**
 * The only event-repository adapter the editor and views use: they know
 * `EventRepositoryPort`, not `Firestore`.
 */
/** The counter's value; a missing document or field counts as zero. */
function eventsHeld(snapshot: { data(): Record<string, unknown> | undefined }) {
	const events = snapshot.data()?.["events"];
	return typeof events === "number" ? events : 0;
}

/** Who is told what became of a save the caller stopped waiting for. */
type WriteWatcher = Pick<
	RejectedWritesController,
	"trackPending" | "confirmPending" | "recordRejected"
>;

export class FirebaseEventRepository implements EventRepositoryPort {
	readonly #firestore: Firestore;

	readonly #online: () => boolean;

	readonly #graceMs: number;

	readonly #writerUid: () => string | undefined;

	readonly #writes: WriteWatcher | undefined;

	constructor(
		firestore: Firestore,
		online: () => boolean = () => appConnectivity().online(),
		graceMs = 4000,
		writerUid: () => string | undefined = () => undefined,
		writes?: WriteWatcher,
	) {
		this.#firestore = firestore;
		this.#online = online;
		this.#graceMs = graceMs;
		this.#writerUid = writerUid;
		this.#writes = writes;
	}

	/**
	 * A save the caller may stop waiting for (HU-1550): what the server says
	 * later goes to `#writes`, so a refusal is not lost. One it answers in time
	 * is settled here: a refusal then reaches the caller as before.
	 */
	async #watchedWrite(write: Promise<void>, pending: PendingWrite) {
		const writes = this.#writes;
		if (!writes || !pending.ownerUid) {
			return boundedWrite(write, this.#online, this.#graceMs);
		}
		const id = writes.trackPending(pending);
		let settled = false;
		write.then(
			() => {
				settled = true;
			},
			() => {},
		);
		try {
			await boundedWrite(write, this.#online, this.#graceMs, {
				onLateSuccess: () => writes.confirmPending(id),
				onLateRejection: (error) => writes.recordRejected(id, error),
			});
		} catch (error) {
			// Refused in time: the caller shows it, so nothing is left pending.
			writes.confirmPending(id);
			throw error;
		}
		if (settled) writes.confirmPending(id);
	}

	async create(values: PlanuEvent, ownerUid: string): Promise<CreatedEvent> {
		// An event is born with its creator as sole member and no guests: the
		// rules reject any other way of starting.
		//
		// ADR 0020: the owner's counter goes up by one in the same transaction.
		// It reads the counter and writes the new value with the event, so two
		// quick writes do not read the same number: Firestore retries the one
		// that lost, which a batch built on a stale read would not.
		//
		// A transaction needs the server, so offline (ADR 0031, option A) the
		// event and the counter go in a batch built on the cached counter: the
		// SDK queues it and sends it when the connection returns, and the rules
		// still enforce the cap on the server.
		const quota = this.#quotaRef(ownerUid);
		const ref = doc(collection(this.#firestore, "events"));
		const content = {
			...toContent(values),
			userId: ownerUid,
			memberIds: [ownerUid],
			roles: {},
			...writtenBy(ownerUid),
			createdAt: serverTimestamp(),
		};
		if (!this.#online()) {
			const held = eventsHeld(await getDoc(quota));
			const batch = writeBatch(this.#firestore);
			batch.set(ref, content);
			batch.set(quota, { events: held + 1, lastEventId: ref.id });
			await this.#watchedWrite(batch.commit(), {
				ownerUid,
				operation: "create",
				values,
			});
			return { id: ref.id };
		}
		await runTransaction(this.#firestore, async (tx) => {
			const held = eventsHeld(await tx.get(quota));
			tx.set(ref, content);
			tx.set(quota, { events: held + 1, lastEventId: ref.id });
		});
		return { id: ref.id };
	}

	/**
	 * Offline, a commit settles only when the server confirms: the write is
	 * already on the device, so the caller does not wait for it.
	 */
	#commitLocally(commit: Promise<void>): Promise<void> {
		return boundedWrite(commit, this.#online, this.#graceMs);
	}

	#quotaRef(ownerUid: string) {
		return doc(this.#firestore, USER_QUOTAS_COLLECTION, ownerUid);
	}

	async update(id: string, values: PlanuEvent): Promise<void> {
		// Editing sends content only. Resending the editor's uid would cost an
		// invited editor their permission, because to the rules that is
		// transferring ownership; and membership is not touched from here, which
		// is what the share dialog is for.
		const writer = this.#writerUid();
		const write = setDoc(
			doc(this.#firestore, "events", id),
			{ ...updateContent(values), ...writtenBy(writer) },
			{
				merge: true,
			},
		);
		await this.#watchedWrite(write, {
			ownerUid: writer ?? "",
			operation: "update",
			editingId: id,
			values,
		});
	}

	async delete(id: string, ownerUid: string): Promise<void> {
		// ADR 0020: free the slot in the same transaction. A counter at zero means
		// a legacy event that was never counted, which has nothing to give back.
		const quota = this.#quotaRef(ownerUid);
		const eventRef = doc(this.#firestore, "events", id);
		if (!this.#online()) return this.#deleteLocally(id, ownerUid);
		await runTransaction(this.#firestore, async (tx) => {
			const held = eventsHeld(await tx.get(quota));
			tx.delete(eventRef);
			if (held > 0) tx.set(quota, { events: held - 1, lastEventId: id });
		});
		await this.#cleanUpAfterDelete(id, ownerUid);
	}

	/**
	 * ADR 0031: the same writes as `delete()`, in a queued batch on the cached
	 * counter. Cleanup needs the server, and the event gone there, so it runs
	 * once the batch is confirmed instead of holding up the caller.
	 */
	async #deleteLocally(id: string, ownerUid: string): Promise<void> {
		const quota = this.#quotaRef(ownerUid);
		const held = eventsHeld(await getDoc(quota));
		const batch = writeBatch(this.#firestore);
		batch.delete(doc(this.#firestore, "events", id));
		if (held > 0) batch.set(quota, { events: held - 1, lastEventId: id });
		const commit = batch.commit();
		commit.then(() => this.#cleanUpAfterDelete(id, ownerUid)).catch(() => {});
		await this.#commitLocally(commit);
	}

	async #cleanUpAfterDelete(id: string, ownerUid: string): Promise<void> {
		// Cleanup runs after the event is gone, never in the same batch: the rules
		// let the owner delete invitations and offers only once the event no longer
		// exists. Both collections are cleaned in parallel; a failure in one never
		// rejects the deletion and never stops the other. Each failure is logged and
		// the leftovers stay orphaned.
		const collections = [
			INVITES_COLLECTION,
			PENDING_INVITES_BY_EMAIL_COLLECTION,
		];
		const results = await Promise.allSettled(
			collections.map((name) => this.#deleteOwnedBy(name, id, ownerUid)),
		);
		for (const [index, name] of collections.entries()) {
			const result = results[index];
			if (result?.status === "rejected") {
				console.error(
					`Cleanup of ${name} after deleting event ${id} failed`,
					result.reason,
				);
			}
		}
	}

	/** Lists by `invitedBy` + `eventId`, as the rules require, deletes in batches. */
	async #deleteOwnedBy(name: string, eventId: string, ownerUid: string) {
		const { docs } = await getDocs(
			query(
				collection(this.#firestore, name),
				where("invitedBy", "==", ownerUid),
				where("eventId", "==", eventId),
			),
		);
		for (let from = 0; from < docs.length; from += DELETE_BATCH_SIZE) {
			const batch = writeBatch(this.#firestore);
			for (const { ref } of docs.slice(from, from + DELETE_BATCH_SIZE)) {
				batch.delete(ref);
			}
			await batch.commit();
		}
	}

	async leave(id: string, uid: string): Promise<void> {
		// `arrayRemove`/`deleteField`, not a client-computed replacement of
		// `memberIds`/`roles`: the rule only cares about the resulting document
		// (see `leavesTheEvent()` in firestore.rules), and this way the write
		// never has to compute the same result minus one uid. The read gets the
		// owner the tombstone must name (ADR 0015).
		const ref = doc(this.#firestore, "events", id);
		const event = await getDoc(ref);
		const batch = writeBatch(this.#firestore);
		batch.update(ref, {
			memberIds: arrayRemove(uid),
			[`roles.${uid}`]: deleteField(),
			...writtenBy(uid),
		});
		batch.set(
			doc(this.#firestore, INVITES_COLLECTION, inviteId(id, uid)),
			inviteTombstone(
				id,
				uid,
				String(event.data()?.["userId"] ?? ""),
				serverTimestamp(),
			),
		);
		await batch.commit();
	}
}
