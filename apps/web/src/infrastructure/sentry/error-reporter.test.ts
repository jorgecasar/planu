import { afterEach, beforeEach, expect, test, vi } from "vitest";

const captureException = vi.fn();
const integration = (name: string) => () => ({ name });
vi.mock("@sentry/browser", () => ({
	init: vi.fn(),
	close: vi.fn(async () => true),
	captureException,
	globalHandlersIntegration: integration("a"),
	browserApiErrorsIntegration: integration("b"),
	breadcrumbsIntegration: integration("c"),
	dedupeIntegration: integration("d"),
	functionToStringIntegration: integration("e"),
	eventFiltersIntegration: integration("f"),
}));

const { startErrorTracking, stopErrorTracking } = await import("./index.js");
const { createSentryErrorReporter } = await import("./error-reporter.js");

beforeEach(() => {
	captureException.mockReset();
	vi.stubEnv("VITE_SENTRY_DSN", "https://key@sentry.invalid/1");
});
afterEach(async () => {
	await stopErrorTracking();
	vi.unstubAllEnvs();
});

test("does nothing while Sentry has not started", () => {
	createSentryErrorReporter().report(new Error("x"), "ai-cover-upload");
	expect(captureException).not.toHaveBeenCalled();
});

test("does nothing without a DSN, even if started was attempted", async () => {
	vi.stubEnv("VITE_SENTRY_DSN", "");
	await startErrorTracking();
	createSentryErrorReporter().report(new Error("x"), "ai-cover-upload");
	expect(captureException).not.toHaveBeenCalled();
});

test("once started it sends a sanitized error with only the context tag", async () => {
	await startErrorTracking();
	createSentryErrorReporter().report(
		new TypeError("Boda de ana@example.com"),
		"ai-cover-upload",
	);
	expect(captureException).toHaveBeenCalledTimes(1);
	const [sent, hint] = captureException.mock.calls[0] ?? [];
	expect(sent.name).toBe("TypeError");
	expect(sent.message).toBe("handled failure: ai-cover-upload");
	expect(hint).toEqual({ tags: { context: "ai-cover-upload" } });
});

test("after consent is withdrawn it stops sending", async () => {
	await startErrorTracking();
	await stopErrorTracking();
	createSentryErrorReporter().report(new Error("x"), "sharing-reload");
	expect(captureException).not.toHaveBeenCalled();
});

test("a failure of the reporter itself never throws", async () => {
	await startErrorTracking();
	captureException.mockImplementation(() => {
		throw new Error("boom");
	});
	expect(() =>
		createSentryErrorReporter().report(new Error("x"), "startup"),
	).not.toThrow();
});
