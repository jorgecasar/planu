import { createWorker, type WorkerScope } from "./service-worker.js";

/**
 * Entry of `/sw.js`. The build bundles it on its own (see `sw-plugin.ts`) and
 * replaces the two constants with the shell it just wrote, so no hash or file
 * list is ever typed by hand.
 */
declare const __PRECACHE__: readonly string[];
declare const __CACHE_NAME__: string;

createWorker(self as unknown as WorkerScope, {
	precache: __PRECACHE__,
	cacheName: __CACHE_NAME__,
});
