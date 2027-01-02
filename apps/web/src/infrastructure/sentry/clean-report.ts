/**
 * Strips an error report down to what is technical before it leaves the
 * browser. Planu is a private planner: any free text (error messages, click
 * selectors, console arguments, URLs, bodies) may quote a plan or an attendee,
 * and it cannot be told apart from harmless text. So this is an allow list:
 * whatever is not named here is not sent.
 */

import type {
	Breadcrumb,
	ErrorEvent,
	Exception,
	StackFrame,
} from "@sentry/browser";

const EVENT_KEYS = [
	"type",
	"event_id",
	"timestamp",
	"platform",
	"level",
	"release",
	"environment",
	"sdk",
	"debug_meta",
] as const;

/** Set by this app only, always from fixed labels. */
const TAG_KEYS = ["context", "reason", "operation", "outcome", "code"];

const CONTEXT_KEYS = ["browser", "os", "device"];

const SCRIPT_PATH = /\.(?:m?js|ts)$/;

function pick<T extends object, K extends keyof T>(
	source: T,
	keys: readonly K[],
): Pick<T, K> {
	const kept = keys.filter((key) => source[key] !== undefined);
	return Object.fromEntries(kept.map((key) => [key, source[key]])) as Pick<
		T,
		K
	>;
}

/** Category and level tell what happened; message and data may quote a plan. */
function cleanBreadcrumb(crumb: Breadcrumb): Breadcrumb {
	const kept = pick(crumb, ["type", "category", "level", "timestamp"]);
	// Its message is the name of the operation, written by this app.
	return crumb.category === "background-write"
		? { ...kept, ...pick(crumb, ["message"]) }
		: kept;
}

/** The script without query or hash; nothing when it is a page or other URL. */
function scriptUrl(filename: string | undefined): string | undefined {
	const path = filename?.split(/[?#]/)[0];
	return path && SCRIPT_PATH.test(path) ? path : undefined;
}

/** A frame outside a script may be a line of the message read as a frame. */
function cleanFrame(frame: StackFrame): StackFrame {
	const filename = scriptUrl(frame.filename);
	if (!filename) return {};
	const kept = pick(frame, ["function", "lineno", "colno", "in_app"]);
	return { ...kept, filename };
}

/** Keeps the type and the stack; the message is dropped. */
function cleanException(exception: Exception): Exception {
	const cleaned: Exception = pick(exception, ["type"]);
	const { mechanism, stacktrace } = exception;
	if (mechanism) cleaned.mechanism = pick(mechanism, ["type", "handled"]);
	if (stacktrace?.frames) {
		cleaned.stacktrace = { frames: stacktrace.frames.map(cleanFrame) };
	}
	return cleaned;
}

/** Only the browser's own description; the address and referrer are dropped. */
function cleanRequest(
	request: NonNullable<ErrorEvent["request"]>,
): NonNullable<ErrorEvent["request"]> {
	const agent = request.headers?.["User-Agent"];
	return agent ? { headers: { "User-Agent": agent } } : {};
}

export function cleanReport(event: ErrorEvent): ErrorEvent {
	const cleaned: ErrorEvent = pick(event, EVENT_KEYS);
	const { exception, breadcrumbs, tags, contexts, request } = event;
	if (exception?.values) {
		cleaned.exception = { values: exception.values.map(cleanException) };
	}
	if (breadcrumbs) cleaned.breadcrumbs = breadcrumbs.map(cleanBreadcrumb);
	if (tags) cleaned.tags = pick(tags, TAG_KEYS);
	if (contexts) cleaned.contexts = pick(contexts, CONTEXT_KEYS);
	if (request) cleaned.request = cleanRequest(request);
	return cleaned;
}
