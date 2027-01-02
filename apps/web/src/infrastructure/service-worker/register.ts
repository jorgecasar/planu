import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";

/**
 * Page side of the service worker (ADR 0030): registers it, notices when a new
 * version is waiting and hands over how to apply it. No `navigator` in here:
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
	errorReporter?: ErrorReporterPort | undefined;
}

export async function registerServiceWorker(
	container: WorkerContainer | undefined,
	options: RegisterOptions,
): Promise<void> {
	if (!container) return;
	let applying = false;

	function reportUnexpected(cause: unknown, context: string): void {
		// Blocked by the browser, or the script could not be fetched (a `TypeError`).
		const expected =
			cause instanceof TypeError ||
			(cause instanceof DOMException && cause.name === "SecurityError");
		if (!expected) options.errorReporter?.report(cause, context);
	}

	function announce(worker: WorkerLike): void {
		options.onUpdateReady(() => {
			// Another tab already applied it: this one only has to reload.
			if (worker.state === "activating" || worker.state === "activated") {
				options.reload();
				return;
			}
			applying = true;
			worker.postMessage({ type: "SKIP_WAITING" });
		});
	}

	// The first visit is claimed by the worker too, and that is no reason to
	// reload: only an update this tab asked for is.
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
			registration.update().catch((cause: unknown) => {
				// Offline or the server is unreachable: the next check will do.
				reportUnexpected(cause, "service-worker-update");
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
		reportUnexpected(cause, "service-worker-register");
	}
}
