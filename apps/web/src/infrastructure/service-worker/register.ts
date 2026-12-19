/**
 * Page side of the service worker (ADR 0030): registers it, notices when a new
 * version is waiting and lets the person apply it. No `navigator` in here:
 * `registerServiceWorker` receives the container, so tests hand it a fake.
 */

export interface WorkerLike {
	state: string;
	postMessage(message: unknown): void;
	addEventListener(type: "statechange", listener: () => void): void;
}

export interface RegistrationLike {
	waiting: WorkerLike | null;
	installing: WorkerLike | null;
	addEventListener(type: "updatefound", listener: () => void): void;
	update(): Promise<unknown>;
}

/** The slice of `ServiceWorkerContainer` this uses. */
export interface WorkerContainer {
	controller: unknown;
	register(url: string, options: { scope: string }): Promise<RegistrationLike>;
	addEventListener(type: "controllerchange", listener: () => void): void;
}

export interface RegisterOptions {
	/** Called when a new version is ready; `apply` makes it take over. */
	onUpdateReady(apply: () => void): void;
	reload(): void;
	/**
	 * Hands over the function that looks for a new version. The page calls it
	 * when it comes back to the foreground and now and then: the browser only
	 * looks on a navigation, and an installed app can stay open for days.
	 */
	watch?(check: () => void): void;
}

export async function registerServiceWorker(
	container: WorkerContainer | undefined,
	options: RegisterOptions,
): Promise<void> {
	if (!container) return;
	let applying = false;

	function announce(worker: WorkerLike): void {
		options.onUpdateReady(() => {
			applying = true;
			worker.postMessage({ type: "SKIP_WAITING" });
		});
	}

	// The first visit is claimed by the worker too, and that is no reason to
	// reload: only an update the person asked for is.
	container.addEventListener("controllerchange", () => {
		if (!applying) return;
		applying = false;
		options.reload();
	});

	try {
		const registration = await container.register("/sw.js", { scope: "/app" });
		// Waiting behind a running version: an update that arrived while the page
		// was closed.
		if (registration.waiting && container.controller) {
			announce(registration.waiting);
		}
		options.watch?.(() => {
			registration.update().catch(() => {
				// Offline or the server is unreachable: the next check will do.
			});
		});
		registration.addEventListener("updatefound", () => {
			const worker = registration.installing;
			worker?.addEventListener("statechange", () => {
				// Installed with no controller is the first install: nothing to update.
				if (worker.state === "installed" && container.controller) {
					announce(worker);
				}
			});
		});
	} catch (cause) {
		// The app works without it: no offline start, nothing else lost.
		console.error("Could not register the service worker", cause);
	}
}
