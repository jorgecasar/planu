import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { parseCliArgs } from "./cli-args.js";
import { createFirestoreMigrationPorts } from "./firestore-migration-stores.js";
import { migrations } from "./index.js";
import { runMigrations } from "./runner.js";

/**
 * `node lib/migrations/cli.js --dry-run|--apply|--rollback [--limit=N]`
 * (ADR 0033).
 *
 * Credentials: Application Default Credentials only. In CI they come from the
 * Workload Identity step of the job, locally from `gcloud auth
 * application-default login`; the project from `GOOGLE_CLOUD_PROJECT`. With
 * `FIRESTORE_EMULATOR_HOST` set, the admin SDK talks to the emulator instead.
 * The database is `planu`, like the functions; `FIRESTORE_DATABASE_ID`
 * overrides it.
 *
 * Prints the result as JSON and exits with 1 when it is not ok.
 */
async function main(): Promise<void> {
	const { mode, limit } = parseCliArgs(process.argv.slice(2));
	const app = initializeApp();
	const firestore = getFirestore(
		app,
		process.env["FIRESTORE_DATABASE_ID"] ?? "planu",
	);
	const result = await runMigrations({
		...createFirestoreMigrationPorts(firestore),
		migrations,
		mode,
		...(limit === undefined ? {} : { limit }),
	});
	console.log(JSON.stringify(result, null, 2));
	if (!result.ok) {
		process.exitCode = 1;
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
