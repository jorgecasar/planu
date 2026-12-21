import {
	type DocumentReference,
	FieldPath,
	FieldValue,
	type Firestore,
	Timestamp,
	type WriteBatch,
} from "firebase-admin/firestore";
import {
	type Backup,
	type BackupStore,
	DELETE_FIELD,
	type DocData,
	type DocReader,
	type DocWriter,
	type LedgerEntry,
	type MigrationStatus,
	type MigrationStore,
	type Patch,
	type ScannedDoc,
} from "./types.js";

/** Ledger collection: one document per migration id. Server only. */
export const LEDGER_COLLECTION = "_migrations";
/** `_migrationBackups/{migrationId}/docs/{docId}`. Server only. */
export const BACKUP_COLLECTION = "_migrationBackups";
/** Below Firestore's 500 writes per batch. */
export const MAX_BATCH_OPS = 400;
const DEFAULT_PAGE_SIZE = 300;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" &&
	value !== null &&
	Object.getPrototypeOf(value) === Object.prototype;

function convert(value: unknown): unknown {
	if (value instanceof Timestamp) {
		return value.toDate();
	}
	if (Array.isArray(value)) {
		return value.map(convert);
	}
	if (isPlainObject(value)) {
		return fromFirestore(value);
	}
	return value;
}

/** Firestore data -> migration data: every timestamp becomes a `Date`. */
export function fromFirestore(data: Record<string, unknown>): DocData {
	return Object.fromEntries(
		Object.entries(data).map(([field, value]) => [field, convert(value)]),
	);
}

/** A document path as one backup document id (no slash). */
export const backupDocId = (path: string) => encodeURIComponent(path);

function toFirestorePatch(patch: Patch): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(patch).map(([field, value]) => [
			field,
			value === DELETE_FIELD ? FieldValue.delete() : value,
		]),
	);
}

/**
 * One open batch shared by the backup store and the writer: a backup and the
 * change after it land in the same commit. `reserve(n)` commits first when the
 * next `n` operations would not fit.
 */
function createBatcher(firestore: Firestore, maxOps: number) {
	let batch: WriteBatch | null = null;
	let ops = 0;
	const commit = async () => {
		// Let go of the batch before committing: if the commit rejects, the
		// shared batcher must not hold the failed operations for the next
		// migration to commit (or fail on) again.
		const pending = batch;
		const pendingOps = ops;
		batch = null;
		ops = 0;
		if (pending && pendingOps > 0) {
			await pending.commit();
		}
	};
	const current = (): WriteBatch => {
		batch ??= firestore.batch();
		ops += 1;
		return batch;
	};
	return {
		async reserve(count: number) {
			if (ops + count > maxOps) {
				await commit();
			}
		},
		set(ref: DocumentReference, data: Record<string, unknown>) {
			current().set(ref, data);
		},
		update(ref: DocumentReference, data: Record<string, unknown>) {
			current().update(ref, data);
		},
		commit,
	};
}

/** Every document of a collection, ordered by id, `pageSize` at a time. */
async function* scanCollection(
	firestore: Firestore,
	collection: string,
	pageSize: number,
): AsyncIterable<{ id: string; path: string; data: DocData }> {
	let after: string | null = null;
	for (;;) {
		let query = firestore
			.collection(collection)
			.orderBy(FieldPath.documentId())
			.limit(pageSize);
		if (after !== null) {
			query = query.startAfter(after);
		}
		const page = await query.get();
		for (const doc of page.docs) {
			yield {
				id: doc.id,
				path: `${collection}/${doc.id}`,
				data: fromFirestore(doc.data()),
			};
		}
		if (page.docs.length < pageSize) {
			return;
		}
		after = page.docs.at(-1)?.id ?? null;
	}
}

const STATUSES: readonly MigrationStatus[] = [
	"applied",
	"failed",
	"rolled-back",
];

function toLedgerEntry(id: string, data: DocData): LedgerEntry {
	const status = data["status"];
	if (!STATUSES.includes(status as MigrationStatus)) {
		throw new Error(
			`ledger entry ${id} has an unknown status: ${String(status)}`,
		);
	}
	const asDate = (value: unknown) => (value instanceof Date ? value : null);
	const counts = isPlainObject(data["counts"]) ? data["counts"] : {};
	return {
		id,
		status: status as MigrationStatus,
		appliedAt: asDate(data["appliedAt"]),
		counts: {
			scanned: Number(counts["scanned"] ?? 0),
			changed: Number(counts["changed"] ?? 0),
			...(counts["restored"] === undefined
				? {}
				: { restored: Number(counts["restored"]) }),
			...(counts["skipped"] === undefined
				? {}
				: { skipped: Number(counts["skipped"]) }),
		},
		error: typeof data["error"] === "string" ? data["error"] : null,
		...(data["rolledBackAt"] === undefined
			? {}
			: { rolledBackAt: asDate(data["rolledBackAt"]) }),
	};
}

/** Firestore rejects `undefined` values: drop them. */
const withoutUndefined = (data: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(data).filter(([, value]) => value !== undefined),
	);

export interface FirestorePortsOptions {
	readonly pageSize?: number;
	readonly maxOps?: number;
}

/**
 * The four ports of the runner (ADR 0033) over the admin SDK. The backup
 * store and the writer share one batch: call `writer.flush()` to commit what
 * is still queued (the runner does).
 */
export function createFirestoreMigrationPorts(
	firestore: Firestore,
	{
		pageSize = DEFAULT_PAGE_SIZE,
		maxOps = MAX_BATCH_OPS,
	}: FirestorePortsOptions = {},
): {
	store: MigrationStore;
	backups: BackupStore;
	reader: DocReader;
	writer: DocWriter;
} {
	// A page of 0 would never end, and fewer than 2 operations per batch would
	// commit a backup apart from the change it protects.
	if (!Number.isInteger(pageSize) || pageSize < 1) {
		throw new RangeError("pageSize must be an integer of at least 1");
	}
	if (!Number.isInteger(maxOps) || maxOps < 2) {
		throw new RangeError("maxOps must be an integer of at least 2");
	}
	const batcher = createBatcher(firestore, maxOps);
	const backupDocs = (migrationId: string) =>
		`${BACKUP_COLLECTION}/${migrationId}/docs`;

	const store: MigrationStore = {
		async list() {
			const snapshot = await firestore.collection(LEDGER_COLLECTION).get();
			return snapshot.docs.map((doc) =>
				toLedgerEntry(doc.id, fromFirestore(doc.data())),
			);
		},
		async save(entry) {
			await firestore
				.doc(`${LEDGER_COLLECTION}/${entry.id}`)
				.set(withoutUndefined({ ...entry }));
		},
	};

	const backups: BackupStore = {
		async save(migrationId, backup) {
			// Room for the backup and the change that follows it.
			await batcher.reserve(2);
			batcher.set(
				firestore.doc(`${backupDocs(migrationId)}/${backupDocId(backup.path)}`),
				{
					path: backup.path,
					before: backup.before,
					fields: [...backup.fields],
					savedAt: new Date(),
				},
			);
		},
		async *list(migrationId) {
			for await (const doc of scanCollection(
				firestore,
				backupDocs(migrationId),
				pageSize,
			)) {
				const { path, before, fields } = doc.data;
				if (
					typeof path === "string" &&
					isPlainObject(before) &&
					Array.isArray(fields)
				) {
					const backup: Backup = {
						path,
						before,
						fields: fields.filter((f): f is string => typeof f === "string"),
					};
					yield backup;
				}
			}
		},
	};

	const reader: DocReader = {
		async *scan(collection): AsyncIterable<ScannedDoc> {
			for await (const { path, data } of scanCollection(
				firestore,
				collection,
				pageSize,
			)) {
				yield { path, data };
			}
		},
		async get(path) {
			const snapshot = await firestore.doc(path).get();
			const data = snapshot.exists ? snapshot.data() : undefined;
			return data ? fromFirestore(data) : null;
		},
	};

	const writer: DocWriter = {
		async update(path, patch) {
			await batcher.reserve(1);
			batcher.update(firestore.doc(path), toFirestorePatch(patch));
		},
		flush: batcher.commit,
	};

	return { store, backups, reader, writer };
}
