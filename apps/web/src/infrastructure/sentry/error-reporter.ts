import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import { toReportableError } from "../../domain/error-report.js";
import { getActiveCapture } from "./index.js";

/**
 * `ErrorReporterPort` over Sentry. A no-op until `startErrorTracking()` has
 * run (so: no consent, no DSN or development means nothing is sent), and
 * again after consent is withdrawn.
 *
 * Only a sanitized error and one tag (`context`) are attached: no user, no
 * extra data, no original message or stack.
 */
export function createSentryErrorReporter(): ErrorReporterPort {
	return {
		report(error, context) {
			const capture = getActiveCapture();
			if (!capture) return;
			try {
				capture(toReportableError(error, context), { tags: { context } });
			} catch {
				// Reporting must never break the flow it observes.
			}
		},
	};
}
