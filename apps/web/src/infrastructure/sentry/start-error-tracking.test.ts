import type { BrowserOptions } from "@sentry/browser";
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

// ── Privacy: no IP inference (HU-1469) ───────────────────────────────────────
interface ParsedEnvelopeItem {
	type: string;
	payload: Record<string, unknown>;
}

function parseEnvelopeItem(body: string | Uint8Array): ParsedEnvelopeItem {
	const raw = typeof body === "string" ? body : new TextDecoder().decode(body);
	const [, itemHeader = "{}", itemPayload = "{}"] = raw.split("\n");
	const header = JSON.parse(itemHeader) as { type?: string };
	const payload = JSON.parse(itemPayload) as Record<string, unknown>;
	return { type: header.type ?? "", payload };
}

test("passes dataCollection with userInfo false to Sentry init", async () => {
	await startErrorTracking();
	const options = init.mock.calls[0]?.[0] as BrowserOptions | undefined;
	expect(options?.dataCollection).toMatchObject({ userInfo: false });
});

/** Sends one event and one session through the real client, without network. */
async function sendThroughRealClient(): Promise<ParsedEnvelopeItem[]> {
	vi.stubEnv("VITE_RELEASE", "test-release");
	await startErrorTracking();

	const capturedOptions = init.mock.calls[0]?.[0] as BrowserOptions | undefined;
	expect(capturedOptions).toBeDefined();

	const sentry =
		await vi.importActual<typeof import("@sentry/browser")>("@sentry/browser");
	const received: ParsedEnvelopeItem[] = [];
	const client = new sentry.BrowserClient({
		...capturedOptions,
		integrations: [],
		stackParser: sentry.defaultStackParser,
		transport: (transportOptions) =>
			sentry.createTransport(transportOptions, (request) => {
				received.push(parseEnvelopeItem(request.body));
				return Promise.resolve({ statusCode: 200 });
			}),
	});

	try {
		sentry.withIsolationScope((scope) => {
			scope.setClient(client);
			client.captureMessage("probe", "info", undefined, scope);
			// Through the client: the global captureSession() reads the current
			// scope, which has no client here.
			client.captureSession(sentry.startSession());
		});
		await client.flush(2000);
	} finally {
		await client.close();
	}

	return received;
}

test("events sent by the client disable IP inference", async () => {
	const received = await sendThroughRealClient();
	const eventItem = received.find((item) => item.type === "event");
	const eventSdk = eventItem?.payload["sdk"] as
		| { settings?: { infer_ip?: string } }
		| undefined;
	expect(eventSdk?.settings?.infer_ip).toBe("never");
});

// Sessions carry no `sdk.settings`: when the SDK infers the address, the
// browser client writes `attrs.ip_address: "{{auto}}"` before sending them.
test("sessions sent by the client do not ask Sentry for the IP address", async () => {
	const received = await sendThroughRealClient();
	const sessionItem = received.find((item) => item.type === "session");
	const sessionAttrs = sessionItem?.payload["attrs"] as
		| { ip_address?: string }
		| undefined;
	expect(sessionItem).toBeDefined();
	expect(sessionAttrs?.ip_address).toBeUndefined();
});
