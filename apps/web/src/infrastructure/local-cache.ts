/**
 * The local copy of the person's data (ADR 0030). Firestore keeps it in
 * IndexedDB so events can be read and edited without a connection; this module
 * decides when that copy must go. No Firebase import: the SDK stays out of
 * startup, and whoever needs to close Firestore hands in `terminate`.
 */

import type { ErrorReporterPort } from "../application/ports/error-reporter.js";
import { REJECTED_WRITES_STORAGE_KEY } from "../application/ports/rejected-writes.js";
import { COVER_CACHE, SHARE_CACHE } from "./service-worker/sw-core.js";

/** Firestore names its databases `firestore/<key>/<project>/main`. */
const FIRESTORE_DB_PREFIX = "firestore/";

/** Who the local copy belongs to: an opaque uid, never shown or sent. */
export const CACHE_OWNER_KEY = "planu.cache-owner";

export interface LocalCacheDeps {
	idb?: IDBFactory | undefined;
	storage?: Storage | undefined;
	/** The Cache API that holds the event covers (ADR 0030). */
	covers?: CacheStorage | undefined;
	errorReporter?: ErrorReporterPort | undefined;
}

/** Storage the person blocked, or that is full, only degrades; the rest is a bug. */
function reportUnexpected(
	reporter: ErrorReporterPort | undefined,
	cause: unknown,
	context: string,
): void {
	const expected =
		cause instanceof DOMException &&
		(cause.name === "SecurityError" || cause.name === "QuotaExceededError");
	if (!expected) reporter?.report(cause, context);
}

/** Runs `work`, reporting an unexpected rejection; a synchronous throw counts too. */
function observed<T>(
	work: () => Promise<T>,
	reporter: ErrorReporterPort | undefined,
	context: string,
): Promise<T> {
	return Promise.resolve()
		.then(work)
		.catch((cause: unknown) => {
			reportUnexpected(reporter, cause, context);
			throw cause;
		});
}

/** Drops the covers (and any image shared and not yet read) the service worker kept. Never throws, never waits long. */
async function wipeCovers(deps: LocalCacheDeps): Promise<void> {
	const covers = "covers" in deps ? deps.covers : globalThis.caches;
	if (!covers) return;
	const reporter = deps.errorReporter;
	// The image of a share nobody picked up goes with them.
	await Promise.all(
		[COVER_CACHE, SHARE_CACHE].map((name) =>
			within(
				observed(() => covers.delete(name), reporter, "local-cache-covers"),
				false,
			),
		),
	);
}

function defaultIdb(): IDBFactory | undefined {
	return globalThis.indexedDB;
}

function defaultStorage(): Storage | undefined {
	try {
		return globalThis.localStorage;
	} catch {
		// Blocked storage throws on access.
		return undefined;
	}
}

/** How long any one step may wait for the browser before it counts as undone. */
const STEP_TIMEOUT_MS = 2000;

/**
 * Settles with `fallback` if `work` rejects or takes too long. Signing out and
 * starting up sit behind these steps, and a browser that never answers a
 * deletion, or a Firestore that never closes, must not freeze them.
 */
function within<T>(
	work: Promise<T>,
	fallback: T,
	ms: number = STEP_TIMEOUT_MS,
): Promise<T> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(fallback), ms);
		work.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			() => {
				clearTimeout(timer);
				resolve(fallback);
			},
		);
	});
}

/** `true` once the browser confirms the deletion; a blocked one is not done. */
function dropDatabase(idb: IDBFactory, name: string): Promise<boolean> {
	return new Promise((resolve) => {
		const request = idb.deleteDatabase(name);
		request.onsuccess = () => resolve(true);
		request.onerror = () => resolve(false);
		// Another connection (a tab of the previous person) holds it open. The
		// deletion finishes by itself later; waiting would hang the caller.
		request.onblocked = () => resolve(false);
	});
}

/**
 * Asks the browser to drop every Firestore database. Resolves `true` when all
 * of them are confirmed gone, or when there is no IndexedDB to hold any, and
 * `false` when they could not be listed or a deletion was blocked or failed:
 * whoever relies on the copy being gone must not assume it then.
 */
export async function wipeFirestoreDatabases(
	idb: IDBFactory | undefined,
	reporter?: ErrorReporterPort,
): Promise<boolean> {
	if (!idb) return true;
	if (typeof idb.databases !== "function") return false;
	try {
		const listed = await within(
			observed(() => idb.databases(), reporter, "local-cache-list"),
			null,
		);
		if (!listed) return false;
		const names = listed
			.map((database) => database.name)
			.filter(
				(name): name is string =>
					typeof name === "string" && name.startsWith(FIRESTORE_DB_PREFIX),
			);
		const done = await Promise.all(
			names.map((name) =>
				within(
					observed(
						() => dropDatabase(idb, name),
						reporter,
						"local-cache-delete",
					),
					false,
				),
			),
		);
		return done.every(Boolean);
	} catch (cause) {
		console.error("Could not list the local databases", cause);
		return false;
	}
}

/**
 * Run before Firestore starts. A copy that belongs to someone else, or to
 * nobody that can be told, is dropped before the new person can read it.
 * Resolves `false` when that could not be verified: the copy must not be used
 * then, and the owner stays as it was.
 */
export async function prepareLocalCache(
	uid: string,
	deps: LocalCacheDeps = {},
): Promise<boolean> {
	const storage = "storage" in deps ? deps.storage : defaultStorage();
	const reporter = deps.errorReporter;
	let owner: string | null = null;
	try {
		owner = storage?.getItem(CACHE_OWNER_KEY) ?? null;
	} catch (cause) {
		reportUnexpected(reporter, cause, "local-cache-owner-read");
	}
	if (owner !== uid) {
		const verified = await wipeFirestoreDatabases(
			"idb" in deps ? deps.idb : defaultIdb(),
			reporter,
		);
		if (!verified) return false;
		await wipeCovers(deps);
	}
	try {
		storage?.setItem(CACHE_OWNER_KEY, uid);
	} catch (cause) {
		// Without storage the owner is not remembered: the next start wipes.
		reportUnexpected(reporter, cause, "local-cache-owner-write");
	}
	return true;
}

export interface ClearLocalCacheDeps extends LocalCacheDeps {
	/** Closes the running Firestore; omitted when the page is about to reload. */
	terminate?: (() => Promise<void>) | undefined;
}

/**
 * Removes the local copy when the session ends. It never throws: signing out
 * and deleting an account must go ahead even if the browser refuses.
 */
export async function clearLocalCache(
	deps: ClearLocalCacheDeps = {},
): Promise<void> {
	const reporter = deps.errorReporter;
	// Each step on its own: one that fails must not leave the next undone.
	if (deps.terminate) {
		const { terminate } = deps;
		// Through a promise, so a synchronous throw is a failure like any other.
		const closed = await within(
			observed(
				async () => {
					await terminate();
					return true;
				},
				reporter,
				"local-cache-terminate",
			),
			false,
		);
		if (!closed) console.error("Could not close Firestore in time");
	}
	await wipeFirestoreDatabases(
		"idb" in deps ? deps.idb : defaultIdb(),
		reporter,
	);
	await wipeCovers(deps);
	try {
		const storage = "storage" in deps ? deps.storage : defaultStorage();
		storage?.removeItem(CACHE_OWNER_KEY);
		storage?.removeItem(REJECTED_WRITES_STORAGE_KEY);
	} catch (cause) {
		// The next start sees another owner, or none, and wipes.
		reportUnexpected(reporter, cause, "local-cache-owner-remove");
	}
}

/**
 * Opens Firestore with a local copy in IndexedDB shared by every tab, so events
 * can be read and edited without a connection. Firestore keeps its in-memory
 * copy when `usable` is false (the previous person's copy could not be verified
 * as gone) or the browser has no IndexedDB. Initialising twice with other
 * settings throws; the instance that exists is used then. The SDK functions come
 * in as an argument so this file never imports Firebase.
 */
export function openFirestore<App, Firestore, Cache, Manager>(
	sdk: {
		initializeFirestore(
			app: App,
			settings: { localCache?: Cache },
			databaseId: string,
		): Firestore;
		getFirestore(app: App, databaseId: string): Firestore;
		persistentLocalCache(settings: { tabManager: Manager }): Cache;
		persistentMultipleTabManager(): Manager;
	},
	app: App,
	databaseId: string,
	usable: boolean,
	hasIndexedDb: boolean = defaultIdb() !== undefined,
): Firestore {
	try {
		return sdk.initializeFirestore(
			app,
			usable && hasIndexedDb
				? {
						localCache: sdk.persistentLocalCache({
							tabManager: sdk.persistentMultipleTabManager(),
						}),
					}
				: {},
			databaseId,
		);
	} catch {
		return sdk.getFirestore(app, databaseId);
	}
}
