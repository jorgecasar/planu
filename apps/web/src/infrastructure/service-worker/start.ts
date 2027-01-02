import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import { registerServiceWorker, type WorkerContainer } from "./register.js";

/** Sentry, loaded only when there is something to report. */
const sentryOnDemand: ErrorReporterPort = {
	report(error, context) {
		void import("../sentry/index.js")
			.then((module) => module.reportHandledFailure(error, context))
			// If the reporter itself cannot load, there is nobody left to tell.
			.catch(() => {});
	},
};

export interface StartOptions {
	container: WorkerContainer | undefined;
	reload(): void;
	/** See `RegisterOptions.watch`. */
	watch?(check: () => void): void;
	/** Gets the `apply` of a waiting version, to use when it costs nothing. */
	onReady?(apply: () => void): void;
	/** Sentry unless told otherwise: passing it from `main.ts` grows the entry chunk. */
	errorReporter?: ErrorReporterPort | undefined;
}

/** Registers the worker and hands over any version that is waiting. */
export async function startServiceWorker(options: StartOptions): Promise<void> {
	await registerServiceWorker(options.container, {
		reload: options.reload,
		errorReporter: options.errorReporter ?? sentryOnDemand,
		...(options.watch ? { watch: options.watch } : {}),
		onUpdateReady(apply) {
			options.onReady?.(apply);
		},
	});
}
