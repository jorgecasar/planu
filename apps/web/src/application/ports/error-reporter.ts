import { createContext } from "@lit/context";

/**
 * Reports a failure the app handled itself (it caught it and showed a
 * message), which would otherwise reach nobody.
 *
 * `context` is a short fixed tag such as `"ai-cover-upload"`, never text
 * derived from user data. Implementations send no personal data and do
 * nothing when error tracking is off (no consent, no DSN, development).
 */
export interface ErrorReporterPort {
	report(error: unknown, context: string): void;
}

export const noopErrorReporter: ErrorReporterPort = { report() {} };

export const errorReporterContext = createContext<ErrorReporterPort>(
	Symbol("planu-error-reporter"),
);
