/**
 * Why reading a web page (`readPageFromUrl`) failed, as a small closed set the
 * UI can explain. It reads the shape of the error and never imports the SDK.
 */
import { isAppCheckFailure, isFetchFailure } from "./ai-failure.js";

/** The reasons the server sends in `details.reason`. */
const SERVER_REASONS = [
	"invalid-url",
	"blocked-address",
	"too-large",
	"unreadable",
	"timeout",
] as const;

export type PageReadErrorReason =
	| (typeof SERVER_REASONS)[number]
	| "signed-out"
	| "rate-limited"
	| "app-check"
	| "offline"
	| "service"
	| "unknown";

export class PageReadError extends Error {
	readonly reason: PageReadErrorReason;

	constructor(reason: PageReadErrorReason, options?: ErrorOptions) {
		super(`Page read failed: ${reason}`, options);
		this.name = "PageReadError";
		this.reason = reason;
	}
}

const BY_FUNCTIONS_CODE = new Map<string, PageReadErrorReason>([
	["functions/unauthenticated", "signed-out"],
	["functions/resource-exhausted", "rate-limited"],
	["functions/invalid-argument", "invalid-url"],
	["functions/failed-precondition", "unreadable"],
	["functions/deadline-exceeded", "timeout"],
	["functions/internal", "service"],
	["functions/unavailable", "service"],
]);

function fromCallable(code: string, details: unknown): PageReadErrorReason {
	const sent = (details as { reason?: unknown } | null | undefined)?.reason;
	return (
		SERVER_REASONS.find((reason) => reason === sent) ??
		BY_FUNCTIONS_CODE.get(code) ??
		"unknown"
	);
}

/** @param online `navigator.onLine`, passed in to keep this function pure. */
export function classifyPageReadError(
	error: unknown,
	online: boolean,
): PageReadErrorReason {
	if (!online) return "offline";
	if (typeof error !== "object" || error === null) return "unknown";

	const { code, message, details } = error as {
		code?: unknown;
		message?: unknown;
		details?: unknown;
	};
	if (typeof code === "string" && code.startsWith("functions/")) {
		return fromCallable(code, details);
	}
	if (isAppCheckFailure(code, message)) return "app-check";
	return isFetchFailure(error, message) ? "offline" : "unknown";
}
