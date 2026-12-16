/**
 * Always an `Error`, so `logger.error(message, error)` writes a stack trace
 * and Cloud Error Reporting can group the failure. A non-Error value (a
 * string, a plain object) is NOT stringified into the log: it could carry
 * request content, so only a fixed placeholder is kept.
 */
export function asError(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error("non-Error value thrown");
}
