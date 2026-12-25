import { describe, expect, test } from "vitest";

/**
 * Stable reasons the client can classify `readPageFromUrl` failures into
 * without importing Firebase SDK classes.
 */
type PageReadErrorReason =
	| "invalid-url"
	| "blocked-address"
	| "too-large"
	| "unreadable"
	| "timeout"
	| "signed-out"
	| "rate-limited"
	| "app-check"
	| "offline"
	| "service"
	| "unknown";

type ClassifyPageReadError = (
	error: unknown,
	online: boolean,
) => PageReadErrorReason;

const MODULE = "./page-read-error.js";

async function loadClassifier(): Promise<ClassifyPageReadError | undefined> {
	try {
		const mod = (await import(/* @vite-ignore */ MODULE)) as {
			classifyPageReadError?: ClassifyPageReadError;
		};
		return mod.classifyPageReadError;
	} catch {
		// Module does not exist yet before implementation.
		return undefined;
	}
}

const callableError = (code: string, details?: unknown) =>
	Object.assign(new Error("readPageFromUrl failed"), {
		code,
		...(details !== undefined ? { details } : {}),
	});

describe("classifyPageReadError", () => {
	test.each<[string, unknown, PageReadErrorReason]>([
		["functions/invalid-argument", { reason: "invalid-url" }, "invalid-url"],
		[
			"functions/invalid-argument",
			{ reason: "blocked-address" },
			"blocked-address",
		],
		["functions/failed-precondition", { reason: "too-large" }, "too-large"],
		["functions/failed-precondition", { reason: "unreadable" }, "unreadable"],
		["functions/deadline-exceeded", { reason: "timeout" }, "timeout"],
	])("maps %s with details %j to %s", async (code, details, expectedReason) => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(classifyPageReadError(callableError(code, details), true)).toBe(
			expectedReason,
		);
	});

	test.each<[string, PageReadErrorReason]>([
		["functions/unauthenticated", "signed-out"],
		["functions/resource-exhausted", "rate-limited"],
		["functions/invalid-argument", "invalid-url"],
		["functions/failed-precondition", "unreadable"],
		["functions/deadline-exceeded", "timeout"],
		["functions/internal", "service"],
		["functions/unavailable", "service"],
		["functions/some-new-code", "unknown"],
		["appCheck/fetch-status-error", "app-check"],
		["app-check/recaptcha-error", "app-check"],
	])("maps %s without details to %s", async (code, expectedReason) => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(classifyPageReadError(callableError(code), true)).toBe(
			expectedReason,
		);
	});

	test("falls back to the functions code when details.reason is unknown or malformed", async () => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(
			classifyPageReadError(
				callableError("functions/failed-precondition", {
					reason: "MARKER_HU930_UNKNOWN_REASON",
				}),
				true,
			),
		).toBe("unreadable");
		expect(
			classifyPageReadError(
				callableError("functions/failed-precondition", null),
				true,
			),
		).toBe("unreadable");
		expect(
			classifyPageReadError(
				callableError("functions/failed-precondition", "too-large"),
				true,
			),
		).toBe("unreadable");
	});

	test("classifies plain error-shaped objects structurally without requiring Firebase classes", async () => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(
			classifyPageReadError(
				{
					code: "functions/invalid-argument",
					details: { reason: "blocked-address" },
				},
				true,
			),
		).toBe("blocked-address");
		expect(
			classifyPageReadError({ code: "functions/unauthenticated" }, true),
		).toBe("signed-out");
	});

	test("classifies App Check and reCAPTCHA error messages as app-check", async () => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(
			classifyPageReadError(
				new Error("App Check is not configured: the cloud stays closed"),
				true,
			),
		).toBe("app-check");
		expect(classifyPageReadError(new Error("reCAPTCHA error."), true)).toBe(
			"app-check",
		);
	});

	test("classifies network fetch failures and offline state as offline", async () => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(classifyPageReadError(new TypeError("Failed to fetch"), true)).toBe(
			"offline",
		);
		expect(
			classifyPageReadError(callableError("functions/internal"), false),
		).toBe("offline");
		expect(classifyPageReadError(new Error("boom"), false)).toBe("offline");
	});

	test("returns unknown for unrecognized errors and non-objects", async () => {
		const classifyPageReadError = await loadClassifier();
		expect(classifyPageReadError).toBeDefined();
		if (!classifyPageReadError) return;

		expect(classifyPageReadError(new Error("boom"), true)).toBe("unknown");
		expect(classifyPageReadError("text", true)).toBe("unknown");
		expect(classifyPageReadError(undefined, true)).toBe("unknown");
		expect(classifyPageReadError(null, true)).toBe("unknown");
	});
});
