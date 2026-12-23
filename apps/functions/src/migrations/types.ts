/**
 * Data migrations (ADR 0033): the contract every migration file follows and
 * the ports the runner talks to. Nothing here knows about Firestore.
 */

/** A document's fields, with timestamps already read as `Date`. */
export type DocData = Record<string, unknown>;

/** Patch value that removes a field instead of setting it. */
export const DELETE_FIELD: unique symbol = Symbol("migrations.deleteField");

/**
 * Top-level field name -> new value (or `DELETE_FIELD`). Dotted paths are not
 * supported: the backup and the restore work on whole top-level fields.
 */
export type Patch = Record<string, unknown>;

export interface ScannedDoc {
	/** Full document path, e.g. `events/abc`. */
	readonly path: string;
	readonly data: DocData;
}

export interface UpContext {
	/** Every document of a top-level collection, in pages. */
	scan(collection: string): AsyncIterable<ScannedDoc>;
	/**
	 * Asks for a change. The runner backs the document up first and writes it
	 * only in `apply`; in `dry-run` it is only counted.
	 */
	update(path: string, patch: Patch): Promise<void>;
}

export interface RestoreCounts {
	readonly restored: number;
	/** Backed-up documents deleted since: never resurrected. */
	readonly skipped: number;
}

export interface DownContext {
	/** Puts back the backed-up fields of every document `up` changed. */
	restoreBackups(): Promise<RestoreCounts>;
}

/**
 * A migration file `NNNN-name.ts`. `up` must be idempotent: it only asks to
 * change documents that do not have the new shape yet, so a second run
 * changes nothing. `down` must be repeatable too.
 */
export interface Migration {
	/** The file name without extension: `0001-complete-event-end`. */
	readonly id: string;
	readonly description: string;
	up(ctx: UpContext): Promise<void>;
	down(ctx: DownContext): Promise<void>;
}

export type MigrationStatus = "applied" | "failed" | "rolled-back";

export interface MigrationCounts {
	readonly scanned: number;
	readonly changed: number;
	readonly restored?: number;
	readonly skipped?: number;
}

/** One document of `_migrations/{id}`. */
export interface LedgerEntry {
	readonly id: string;
	readonly status: MigrationStatus;
	readonly appliedAt: Date | null;
	readonly counts: MigrationCounts;
	readonly error: string | null;
	readonly rolledBackAt?: Date | null;
}

/** The ledger collection `_migrations`. */
export interface MigrationStore {
	list(): Promise<LedgerEntry[]>;
	save(entry: LedgerEntry): Promise<void>;
}

/** A document as it was before `up` touched it, and which fields it touched. */
export interface Backup {
	readonly path: string;
	readonly before: DocData;
	readonly fields: readonly string[];
}

/**
 * `_migrationBackups/{migrationId}/docs/{docId}`. `save` may only queue the
 * write: the Firestore adapter puts it in the same batch as the change that
 * follows it, so both land or neither does.
 */
export interface BackupStore {
	save(migrationId: string, backup: Backup): Promise<void>;
	list(migrationId: string): AsyncIterable<Backup>;
}

export interface DocReader {
	scan(collection: string): AsyncIterable<ScannedDoc>;
	get(path: string): Promise<DocData | null>;
}

/** Batched writes (at most 400 operations per commit in Firestore). */
export interface DocWriter {
	update(path: string, patch: Patch): Promise<void>;
	/** Commits whatever is still queued. */
	flush(): Promise<void>;
}
