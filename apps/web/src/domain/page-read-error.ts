/**
 * Why reading a web page (`readPageFromUrl`) failed, as a small closed set the
 * UI can explain. It reads the shape of the error and never imports the SDK.
 */

import { msg } from "@lit/localize";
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

/** Why the page behind a link could not be read, in words the person understands. */
export function explainPageReason(reason: PageReadErrorReason): string {
	switch (reason) {
		case "invalid-url":
			return msg(
				"That link is not valid. Check it, or create the event by hand.",
			);
		case "blocked-address":
			return msg(
				"That address cannot be opened. Use a public web page, or create the event by hand.",
			);
		case "too-large":
			return msg(
				"That page is too large to read. Paste its text instead, or create the event by hand.",
			);
		case "unreadable":
			return msg(
				"That page could not be read. Paste its text instead, or create the event by hand.",
			);
		case "timeout":
			return msg(
				"That page took too long to answer. Try again, or create the event by hand.",
			);
		case "signed-out":
			return msg(
				"Your session has expired. Sign in again to read links, or create the event by hand.",
			);
		case "rate-limited":
			return msg(
				"You have read too many links for now. Try again later or create the event by hand.",
			);
		case "app-check":
			return msg(
				"This app could not be verified. Reload the page and try again, or create the event by hand.",
			);
		case "offline":
			return msg(
				"You seem to be offline. Reading a link needs a connection. Try again later or create the event by hand.",
			);
		case "service":
			return msg(
				"The link reader is not responding right now. Try again in a few minutes or create the event by hand.",
			);
		case "unknown":
			return msg(
				"Something went wrong while reading that link. Try again or create the event by hand.",
			);
	}
}
