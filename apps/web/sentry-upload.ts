const WARNING_PREFIX = "::warning title=Sentry upload failed::";

interface ReportOptions {
	/** Auth token to redact from the message. */
	token?: string;
	log?: (line: string) => void;
}

function describeError(error: unknown): string {
	try {
		return String(error instanceof Error ? error.message : error);
	} catch {
		// E.g. an object without a prototype, which has no string conversion.
		return "unknown error";
	}
}

function toSingleLine(message: string, token: string | undefined): string {
	const redacted = token ? message.replaceAll(token, "***") : message;
	return redacted.replace(/\r\n|\r|\n/g, " ");
}

/**
 * Turns a failed release or source map upload into a GitHub warning.
 *
 * It never throws: as the Sentry plugin's `errorHandler`, throwing would fail
 * the build and stop the publication.
 */
export function reportSentryUploadError(
	error: unknown,
	{ token, log = console.log }: ReportOptions = {},
): void {
	try {
		log(`${WARNING_PREFIX}${toSingleLine(describeError(error), token)}`);
	} catch {
		// The log sink itself failed: there is nowhere left to report to.
	}
}
