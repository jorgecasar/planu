import {
	type BackupStore,
	DELETE_FIELD,
	type DocData,
	type DocReader,
	type DocWriter,
	type LedgerEntry,
	type Migration,
	type MigrationCounts,
	type MigrationStore,
	type Patch,
	type RestoreCounts,
	type UpContext,
} from "./types.js";

export type RunMode = "dry-run" | "apply" | "rollback";

export interface RunOptions {
	readonly store: MigrationStore;
	readonly backups: BackupStore;
	readonly reader: DocReader;
	readonly writer: DocWriter;
	readonly migrations: readonly Migration[];
	readonly mode: RunMode;
	/** Most migrations `apply` (or `dry-run`) goes through. Default: all. */
	readonly limit?: number;
	readonly now?: () => Date;
}

export interface MigrationResult {
	readonly id: string;
	readonly status: "would-apply" | "applied" | "failed" | "rolled-back";
	readonly counts: MigrationCounts;
	readonly error?: string;
}

export interface RunResult {
	readonly ok: boolean;
	readonly mode: RunMode;
	readonly results: MigrationResult[];
	readonly error?: string;
}

const ID_PATTERN = /^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** Throws on a list that would make the order or the ledger ambiguous. */
function sortedMigrations(migrations: readonly Migration[]): Migration[] {
	const seen = new Set<string>();
	for (const { id } of migrations) {
		if (!ID_PATTERN.test(id)) {
			throw new Error(`migration id "${id}" is not NNNN-kebab-case`);
		}
		if (seen.has(id)) {
			throw new Error(`migration id "${id}" is duplicated`);
		}
		seen.add(id);
	}
	return [...migrations].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Runs `up` with a context that counts every requested change and, when
 * `write` is on, backs the document up and then queues the change. The
 * backup of a document `up` just scanned reuses the scanned data; any other
 * document is read first.
 */
async function runUp(
	migration: Migration,
	options: RunOptions,
	write: boolean,
	counts: { scanned: number; changed: number },
): Promise<void> {
	const { reader, writer, backups } = options;
	let lastScanned: { path: string; data: DocData } | null = null;
	const ctx: UpContext = {
		async *scan(collection) {
			for await (const doc of reader.scan(collection)) {
				counts.scanned += 1;
				lastScanned = doc;
				yield doc;
			}
		},
		async update(path: string, patch: Patch) {
			const fields = Object.keys(patch);
			if (fields.length === 0) {
				return;
			}
			if (write) {
				const scanned: { path: string; data: DocData } | null = lastScanned;
				const before =
					scanned && scanned.path === path
						? scanned.data
						: await reader.get(path);
				if (!before) {
					throw new Error(`cannot back up missing document ${path}`);
				}
				await backups.save(migration.id, { path, before, fields });
				await writer.update(path, patch);
			}
			counts.changed += 1;
		},
	};
	await migration.up(ctx);
	if (write) {
		await writer.flush();
	}
}

async function restoreBackups(
	migration: Migration,
	{ backups, reader, writer }: RunOptions,
): Promise<RestoreCounts> {
	let restored = 0;
	let skipped = 0;
	for await (const backup of backups.list(migration.id)) {
		// Deleted since: putting it back would undo someone's deletion.
		if ((await reader.get(backup.path)) === null) {
			skipped += 1;
			continue;
		}
		const patch: Patch = {};
		for (const field of backup.fields) {
			patch[field] =
				field in backup.before ? backup.before[field] : DELETE_FIELD;
		}
		await writer.update(backup.path, patch);
		restored += 1;
	}
	await writer.flush();
	return { restored, skipped };
}

async function apply(
	pending: Migration[],
	options: RunOptions,
	now: () => Date,
): Promise<RunResult> {
	const write = options.mode === "apply";
	const results: MigrationResult[] = [];
	for (const migration of pending) {
		const counts = { scanned: 0, changed: 0 };
		try {
			await runUp(migration, options, write, counts);
		} catch (error) {
			const message = messageOf(error);
			if (write) {
				await options.store.save({
					id: migration.id,
					status: "failed",
					appliedAt: null,
					counts: { ...counts },
					error: message,
				});
			}
			results.push({
				id: migration.id,
				status: "failed",
				counts: { ...counts },
				error: message,
			});
			return { ok: false, mode: options.mode, results };
		}
		if (write) {
			await options.store.save({
				id: migration.id,
				status: "applied",
				appliedAt: now(),
				counts: { ...counts },
				error: null,
			});
		}
		results.push({
			id: migration.id,
			status: write ? "applied" : "would-apply",
			counts: { ...counts },
		});
	}
	return { ok: true, mode: options.mode, results };
}

async function rollback(
	ledger: LedgerEntry[],
	migrations: Migration[],
	options: RunOptions,
	now: () => Date,
): Promise<RunResult> {
	// `apply` stops at the first failure, so a `failed` entry is always the
	// newest attempt and may have left batches (and their backups) behind:
	// it is what to undo first. Otherwise, the last applied one.
	const failed = ledger.find((entry) => entry.status === "failed");
	const applied = ledger
		.filter((entry) => entry.status === "applied")
		.sort(
			(a, b) =>
				(a.appliedAt?.getTime() ?? 0) - (b.appliedAt?.getTime() ?? 0) ||
				a.id.localeCompare(b.id),
		);
	const last = failed ?? applied.at(-1);
	if (!last) {
		return { ok: true, mode: "rollback", results: [] };
	}
	const migration = migrations.find(({ id }) => id === last.id);
	if (!migration) {
		return {
			ok: false,
			mode: "rollback",
			results: [],
			error: `last applied migration ${last.id} is not in the code: nothing to run its down with`,
		};
	}

	let restore: RestoreCounts = { restored: 0, skipped: 0 };
	try {
		await migration.down({
			async restoreBackups() {
				restore = await restoreBackups(migration, options);
				return restore;
			},
		});
	} catch (error) {
		const message = `rollback: ${messageOf(error)}`;
		await options.store.save({ ...last, error: message });
		return {
			ok: false,
			mode: "rollback",
			results: [
				{ id: last.id, status: "failed", counts: last.counts, error: message },
			],
		};
	}
	const counts = { ...last.counts, ...restore };
	await options.store.save({
		...last,
		status: "rolled-back",
		counts,
		error: null,
		rolledBackAt: now(),
	});
	return {
		ok: true,
		mode: "rollback",
		results: [{ id: last.id, status: "rolled-back", counts }],
	};
}

/**
 * The migration runner (ADR 0033). Pure: everything it touches comes in
 * through the ports.
 *
 * - `dry-run`: runs the pending `up`s counting changes, writes nothing.
 * - `apply`: runs them in id order and stops at the first failure, which is
 *   recorded as `failed` and runs again next time.
 * - `rollback`: runs the `down` of the failed migration, if any, else of the
 *   last applied one; only one per run.
 *
 * Applied and rolled-back migrations are never run again.
 */
export async function runMigrations(options: RunOptions): Promise<RunResult> {
	const migrations = sortedMigrations(options.migrations);
	const now = options.now ?? (() => new Date());
	const ledger = await options.store.list();

	if (options.mode === "rollback") {
		return rollback(ledger, migrations, options, now);
	}

	const done = new Set(
		ledger
			.filter((entry) => entry.status !== "failed")
			.map((entry) => entry.id),
	);
	const pending = migrations
		.filter(({ id }) => !done.has(id))
		.slice(0, options.limit ?? Number.POSITIVE_INFINITY);
	return apply(pending, options, now);
}
