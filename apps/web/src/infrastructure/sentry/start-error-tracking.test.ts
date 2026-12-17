import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Only what Sentry 11 exports under these names: asking for a name it no
// longer has (inboundFiltersIntegration) makes the mock throw, as the SDK does.
const integration = (name: string) => () => ({ name });
const init = vi.fn();
const captureException = vi.fn();
vi.mock("@sentry/browser", () => ({
	init,
	close: vi.fn(),
	captureException,
	globalHandlersIntegration: integration("GlobalHandlers"),
	browserApiErrorsIntegration: integration("BrowserApiErrors"),
	breadcrumbsIntegration: integration("Breadcrumbs"),
	dedupeIntegration: integration("Dedupe"),
	functionToStringIntegration: integration("FunctionToString"),
	eventFiltersIntegration: integration("EventFilters"),
}));

const { recordAppCheckFailure, startErrorTracking, stopErrorTracking } =
	await import("./index.js");

beforeEach(() => {
	vi.stubEnv("VITE_SENTRY_DSN", "https://key@sentry.invalid/1");
	init.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

test("starts with the explicit integration list, event filters included", async () => {
	await startErrorTracking();
	const options = init.mock.calls[0]?.[0];
	expect(options.defaultIntegrations).toBe(false);
	expect(options.integrations.map((i: { name: string }) => i.name)).toEqual([
		"GlobalHandlers",
		"BrowserApiErrors",
		"Breadcrumbs",
		"Dedupe",
		"FunctionToString",
		"EventFilters",
	]);
});

test("without a DSN it does not start", async () => {
	vi.stubEnv("VITE_SENTRY_DSN", "");
	await startErrorTracking();
	expect(init).not.toHaveBeenCalled();
});

// ── App Check failures (HU-702) ──────────────────────────────────────────────
test("an App Check failure while tracking is off is kept and replayed once it starts", async () => {
	await stopErrorTracking();
	captureException.mockReset();
	recordAppCheckFailure("token");
	expect(captureException).not.toHaveBeenCalled();

	await startErrorTracking();

	expect(captureException).toHaveBeenCalledTimes(1);
	const [error] = captureException.mock.calls[0] ?? [];
	expect((error as Error).message).toBe("handled failure: app-check token");
});

test("with tracking on, an App Check failure goes out at once, tagged with its reason", async () => {
	await startErrorTracking();
	captureException.mockReset();

	recordAppCheckFailure("start");

	expect(captureException).toHaveBeenCalledTimes(1);
	const [error, hint] = captureException.mock.calls[0] ?? [];
	expect((error as Error).message).toBe("handled failure: app-check start");
	expect(hint).toEqual({ tags: { context: "app-check", reason: "start" } });
});
