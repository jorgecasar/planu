/**
 * Error tracking with Sentry. Real-user performance is Firebase's half and
 * lives in `../firebase/observability.ts`, which starts both.
 *
 * The SDK loads **after the first paint and deferred**. It does not help the
 * user see their screen sooner, and adding it to startup would undo a good
 * part of the performance work: the initial JavaScript went from 266 kB
 * compressed down to about 124.
 *
 * None of this runs in development: it would only clutter the project with
 * emulator noise.
 */

import { toReportableError } from "../../domain/error-report.js";
import {
	bufferStartupReport,
	flushStartupErrors,
} from "../../domain/startup-buffer.js";
import { cleanReport } from "./clean-report.js";

/** Waits for the browser to be idle, or for a fixed delay if it isn't supported. */
function whenIdle(task: () => void): void {
	const idle = (
		globalThis as { requestIdleCallback?: (cb: () => void) => number }
	).requestIdleCallback;

	if (idle) idle(task);
	else setTimeout(task, 3000);
}

/**
 * Waits for the main content to paint, and only then for idle time.
 *
 * `requestIdleCallback` on its own does **not** wait for paint: it fires on
 * the first gap of inactivity, and that gap arrives earlier. Measured in
 * production, the Sentry and Firebase Performance chunks were downloading
 * between 1142 and 1251 ms, with LCP at 1481 ms: they were competing for
 * bandwidth and main thread right in the window that tolerates it worst.
 *
 * The double `requestAnimationFrame` fixes that: the second one runs after
 * the compositor has painted the frame that the first one queued.
 */
export function afterMainPaint(task: () => void): void {
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			whenIdle(task);
		});
	});
}

/**
 * Error tracking.
 *
 * Without a DSN it does nothing: this way the repo works without a Sentry
 * account, and whoever deploys decides whether they want to send errors.
 */
/** Set only while the SDK is running; handled-failure reports go through it. */
let activeCapture:
	| ((error: Error, hint: { tags: Record<string, string> }) => unknown)
	| undefined;

/**
 * Sends a failure the app handled itself: a sanitized error and one tag. A
 * no-op when tracking is off.
 */
export function reportHandledFailure(error: unknown, context: string): void {
	const capture = activeCapture;
	if (!capture) return;
	try {
		capture(toReportableError(error, context), { tags: { context } });
	} catch {
		// Reporting must never break the flow it observes.
	}
}

export async function startErrorTracking(): Promise<void> {
	const dsn = import.meta.env.VITE_SENTRY_DSN;
	if (!dsn) return;

	// Destructured and not as a namespace: with `import * as Sentry`, Rollup
	// keeps the whole module and Session Replay travelled along anyway.
	const {
		init,
		captureException,
		globalHandlersIntegration,
		browserApiErrorsIntegration,
		breadcrumbsIntegration,
		dedupeIntegration,
		functionToStringIntegration,
		eventFiltersIntegration,
	} = await import("@sentry/browser");

	init({
		dsn,
		// `userInfo` defaults to `true` in SDK v11, which asks Sentry to infer
		// the IP address (and from it the location) of whoever sends an event or
		// a session. The events come from a private planner: never infer it.
		dataCollection: { userInfo: false },
		// Nothing that can quote a plan leaves the browser.
		beforeSend: cleanReport,
		release: import.meta.env.VITE_RELEASE,
		// Errors only. Performance traces come from Firebase Performance, and
		// enabling them here would duplicate cost and weight.
		tracesSampleRate: 0,
		// Explicit and not the defaults: without this list, `init` references
		// the full set and Rollup cannot drop Session Replay or the Feedback
		// widget. They were in the bundle —455 KiB raw, with 83% unused— just
		// to never run.
		defaultIntegrations: false,
		integrations: [
			globalHandlersIntegration(),
			browserApiErrorsIntegration(),
			breadcrumbsIntegration(),
			dedupeIntegration(),
			functionToStringIntegration(),
			eventFiltersIntegration(),
		],
	});

	activeCapture = captureException;
	flushStartupErrors({ captureException });
}

/**
 * Stops sending: closes the client, so nothing is reported until
 * `startErrorTracking()` runs again. Called when consent is withdrawn.
 */
export async function stopErrorTracking(): Promise<void> {
	activeCapture = undefined;
	if (!import.meta.env.VITE_SENTRY_DSN) return;
	const { close } = await import("@sentry/browser");
	await close();
}

/**
 * A client that has no App Check token: the start failed (`start`) or the
 * token could not be obtained (`token`). Once per reason and session; the
 * caller sees to that. Sent at once when tracking is on, and otherwise kept to
 * go out only if tracking starts, which needs the person's consent. Carries
 * the reason and nothing about the person.
 */
export function recordAppCheckFailure(reason: "start" | "token"): void {
	const error = toReportableError(undefined, `app-check ${reason}`);
	const capture = activeCapture;
	if (!capture) {
		bufferStartupReport(error);
		return;
	}
	try {
		capture(error, { tags: { context: "app-check", reason } });
	} catch {
		// Reporting must never break the flow it observes.
	}
}

function codeOf(error: unknown): string {
	const { code } = Object(error) as { code?: unknown };
	return code === undefined ? "unknown" : String(code);
}

/**
 * A write whose callers swallow failure (T65): success is a breadcrumb, a
 * failure a synthetic exception tagged `operation`, `outcome` and `code`.
 */
export function recordBackgroundWrite(
	operation: string,
	outcome: "success" | "permission-denied" | "failure",
	error?: unknown,
): void {
	if (import.meta.env.DEV || !import.meta.env.VITE_SENTRY_DSN) return;

	afterMainPaint(() => {
		void import("@sentry/browser")
			.then(({ addBreadcrumb, captureException }) => {
				if (outcome === "success") {
					addBreadcrumb({
						category: "background-write",
						message: operation,
						level: "info",
					});
				} else {
					// Never the original: Firestore messages can embed the document
					// path, `userDirectory/<email hash>` or `userProfiles/<uid>`.
					captureException(new Error(`${operation}: ${outcome}`), {
						tags: { operation, outcome, code: codeOf(error) },
					});
				}
			})
			.catch(() => {});
	});
}
