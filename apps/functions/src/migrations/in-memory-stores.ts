import {
	type Backup,
	type BackupStore,
	DELETE_FIELD,
	type DocData,
	type DocReader,
	type DocWriter,
	type LedgerEntry,
	type MigrationStore,
	type Patch,
	type ScannedDoc,
} from "./types.js";

/**
 * In-memory ports for tests: one `Map` of documents by path, a ledger and the
 * backups. `log` records every write in order, to check that the backup comes
 * before the change.
 */
export function createInMemoryStores(initial: Record<string, DocData> = {}) {
	const docs = new Map<string, DocData>(
		Object.entries(initial).map(([path, data]) => [path, { ...data }]),
	);
	const ledger = new Map<string, LedgerEntry>();
	const backups = new Map<string, Map<string, Backup>>();
	const log: string[] = [];
	let failOnUpdate: string | null = null;
	let flushes = 0;

	const reader: DocReader = {
		async *scan(collection): AsyncIterable<ScannedDoc> {
			for (const [path, data] of [...docs.entries()].sort(([a], [b]) =>
				a.localeCompare(b),
			)) {
				const parts = path.split("/");
				if (parts.length === 2 && parts[0] === collection) {
					yield { path, data: { ...data } };
				}
			}
		},
		async get(path) {
			const data = docs.get(path);
			return data ? { ...data } : null;
		},
	};

	const writer: DocWriter = {
		async update(path: string, patch: Patch) {
			if (path === failOnUpdate) {
				throw new Error(`write refused: ${path}`);
			}
			const current = docs.get(path);
			if (!current) {
				throw new Error(`no document: ${path}`);
			}
			const next = { ...current };
			for (const [field, value] of Object.entries(patch)) {
				if (value === DELETE_FIELD) {
					delete next[field];
				} else {
					next[field] = value;
				}
			}
			docs.set(path, next);
			log.push(`update ${path}`);
		},
		async flush() {
			flushes += 1;
		},
	};

	const backupStore: BackupStore = {
		async save(migrationId, backup) {
			const forMigration = backups.get(migrationId) ?? new Map();
			forMigration.set(backup.path, structuredClone(backup));
			backups.set(migrationId, forMigration);
			log.push(`backup ${migrationId} ${backup.path}`);
		},
		async *list(migrationId) {
			for (const backup of backups.get(migrationId)?.values() ?? []) {
				yield backup;
			}
		},
	};

	const store: MigrationStore = {
		async list() {
			return [...ledger.values()];
		},
		async save(entry) {
			ledger.set(entry.id, entry);
			log.push(`ledger ${entry.id} ${entry.status}`);
		},
	};

	return {
		docs,
		ledger,
		backups,
		log,
		reader,
		writer,
		backupStore,
		store,
		failUpdatesOf(path: string | null) {
			failOnUpdate = path;
		},
		get flushes() {
			return flushes;
		},
	};
}
