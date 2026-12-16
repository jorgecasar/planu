import { reloadOnceOnStaleChunk } from "./reload-on-stale-chunk.js";

/**
 * Wraps the `import()` of a dialog that only matters after a user action.
 *
 * The returned loader imports at most once (callers share the promise) and
 * resolves to whether the module is now defined. If the chunk is gone (a tab
 * left open across a deploy) it asks for one reload, as the route imports
 * in `app-shell.ts` do, and forgets the failure so the next call retries.
 */
export function loadDialog(
	importer: () => Promise<unknown>,
	onStale: () => void = () => {
		reloadOnceOnStaleChunk();
	},
): () => Promise<boolean> {
	let pending: Promise<boolean> | undefined;
	return () => {
		pending ??= importer().then(
			() => true,
			() => {
				pending = undefined;
				onStale();
				return false;
			},
		);
		return pending;
	};
}
