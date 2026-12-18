import { isShellCache } from "./sw-core.js";

/**
 * Switch that retires the service worker (ADR 0030): unregisters every worker
 * and drops the shell caches, so the app behaves as a plain web page again.
 * Never throws: it runs at startup and must not stop the app from starting.
 */
export async function retireServiceWorkers(
	container:
		| {
				getRegistrations(): Promise<
					readonly { unregister(): Promise<unknown> }[]
				>;
		  }
		| undefined,
	cacheStorage:
		| {
				keys(): Promise<string[]>;
				delete(name: string): Promise<unknown>;
		  }
		| undefined,
): Promise<void> {
	try {
		for (const registration of (await container?.getRegistrations()) ?? []) {
			await registration.unregister().catch(() => {});
		}
	} catch {
		// Nothing to retire, or no way to ask.
	}
	try {
		for (const name of (await cacheStorage?.keys()) ?? []) {
			if (isShellCache(name)) await cacheStorage?.delete(name);
		}
	} catch {
		// Same: the caches are only an optimisation.
	}
}
