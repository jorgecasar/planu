/**
 * Why a cloud AI generation failed, as a small closed set the UI can
 * explain. The mapping is pure: it reads the shape of the error (`code`,
 * `message`) and never imports the SDK, so any provider's error fits.
 */
export type AiFailureReason =
	| "app-check"
	| "signed-out"
	| "not-allowed"
	| "daily-cap"
	| "too-large"
	| "offline"
	| "service"
	| "blocked"
	| "unknown";

const REASONS: readonly AiFailureReason[] = [
	"app-check",
	"signed-out",
	"not-allowed",
	"daily-cap",
	"too-large",
	"offline",
	"service",
	"blocked",
	"unknown",
];

/**
 * Whether a failure is a bug or an outage worth reporting. Quota, permission,
 * blocked content, size, sign-in, offline and App Check are normal outcomes
 * the person is told about; only `service` and `unknown` are unexpected.
 */
export function isUnexpectedAiFailure(reason: AiFailureReason): boolean {
	return reason === "service" || reason === "unknown";
}

export function isAiFailureReason(value: unknown): value is AiFailureReason {
	return REASONS.includes(value as AiFailureReason);
}

const BY_FUNCTIONS_CODE: Record<string, AiFailureReason> = {
	unauthenticated: "signed-out",
	"permission-denied": "not-allowed",
	"resource-exhausted": "daily-cap",
	"invalid-argument": "too-large",
	unavailable: "service",
	internal: "service",
	"deadline-exceeded": "service",
	"failed-precondition": "blocked",
};

/**
 * @param online whether the browser believes it has a network
 * (`navigator.onLine`); passed in to keep this function pure.
 */
export function classifyAiFailure(
	error: unknown,
	online: boolean,
): AiFailureReason {
	if (!online) return "offline";
	if (typeof error !== "object" || error === null) return "unknown";

	const { code, message } = error as { code?: unknown; message?: unknown };
	if (typeof code === "string") {
		if (/^(appCheck|app-check)\//.test(code)) return "app-check";
		const known = BY_FUNCTIONS_CODE[code.replace(/^functions\//, "")];
		if (code.startsWith("functions/")) return known ?? "unknown";
	}
	if (typeof message === "string") {
		if (/app check|recaptcha/i.test(message)) return "app-check";
		if (
			error instanceof TypeError &&
			/failed to fetch|networkerror|load failed/i.test(message)
		)
			return "offline";
	}
	return "unknown";
}
