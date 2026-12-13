import { expect, test } from "vitest";
import { classifyAiFailure } from "./ai-failure.js";

const code = (c: string) => Object.assign(new Error("x"), { code: c });

test.each([
	["functions/unauthenticated", "signed-out"],
	["functions/permission-denied", "not-allowed"],
	["functions/resource-exhausted", "daily-cap"],
	["functions/invalid-argument", "too-large"],
	["functions/unavailable", "service"],
	["functions/internal", "service"],
	["functions/deadline-exceeded", "service"],
	["functions/failed-precondition", "service"],
	["functions/some-new-code", "unknown"],
	["appCheck/fetch-status-error", "app-check"],
	["app-check/recaptcha-error", "app-check"],
	["appCheck/throttled", "app-check"],
])("%s -> %s", (c, reason) => {
	expect(classifyAiFailure(code(c), true)).toBe(reason);
});

test("the explicit missing App Check configuration is an app-check failure", () => {
	expect(
		classifyAiFailure(
			new Error("App Check is not configured: the cloud stays closed"),
			true,
		),
	).toBe("app-check");
});

test("reCAPTCHA failures are app-check failures", () => {
	expect(classifyAiFailure(new Error("reCAPTCHA error."), true)).toBe(
		"app-check",
	);
});

test("a failed fetch is offline", () => {
	expect(classifyAiFailure(new TypeError("Failed to fetch"), true)).toBe(
		"offline",
	);
});

test("being offline wins over whatever the error says", () => {
	expect(classifyAiFailure(code("functions/internal"), false)).toBe("offline");
	expect(classifyAiFailure(new Error("boom"), false)).toBe("offline");
});

test("anything else is unknown, including non-errors", () => {
	expect(classifyAiFailure(new Error("boom"), true)).toBe("unknown");
	expect(classifyAiFailure("text", true)).toBe("unknown");
	expect(classifyAiFailure(undefined, true)).toBe("unknown");
	expect(classifyAiFailure(null, true)).toBe("unknown");
});
