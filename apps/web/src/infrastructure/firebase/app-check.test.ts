import type { FirebaseApp } from "firebase/app";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const initializeAppCheck = vi.fn();
const getToken = vi.fn();
const ReCaptchaEnterpriseProvider = vi.fn(function (
	this: { key: string },
	key,
) {
	this.key = key;
});
vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	getToken,
	ReCaptchaEnterpriseProvider,
}));

vi.hoisted(() => {
	(import.meta.env as Record<string, string>)["VITE_APP_CHECK_SITE_KEY"] =
		"MARKER_SITE_HU1455";
});

const callable = vi.fn(async (_data: unknown) => ({ data: {} }));
const httpsCallable = vi.fn((..._args: unknown[]) => callable);
const connectFunctionsEmulator = vi.fn();
const functionsByApp = new WeakMap<object, { app: object; region: unknown }>();
const getFunctions = vi.fn((app: object, region: unknown) => {
	let instance = functionsByApp.get(app);
	if (!instance) {
		instance = { app, region };
		functionsByApp.set(app, instance);
	}
	return instance;
});
vi.mock("firebase/functions", () => ({
	connectFunctionsEmulator,
	getFunctions,
	httpsCallable,
}));

const { startAppCheck, startAppCheckAtStartup, resetAppCheckWarning } =
	await import("./app-check.js");
const {
	createCloudAiAdapter,
	createPageReaderAdapter,
	createShareLinkPreviewAdapter,
	createSuggestedInfoAdapter,
} = await import("./cloud-ai-adapter.js");
const { createAdminApiAdapter } = await import("./admin-api-adapter.js");
const { createCalendarLinkAdapter } = await import("./sharing-adapter.js");

let n = 0;
const newApp = () => ({ name: `app-${n++}` }) as FirebaseApp;

beforeEach(() => {
	initializeAppCheck.mockReset();
	getToken.mockReset();
	ReCaptchaEnterpriseProvider.mockClear();
	resetAppCheckWarning();
	vi.restoreAllMocks();
});

test("startAppCheck starts once per app, however many callers", async () => {
	const app = newApp();
	await Promise.all([startAppCheck(app, "key"), startAppCheck(app, "key")]);
	await startAppCheck(app, "key");
	expect(initializeAppCheck).toHaveBeenCalledTimes(1);
	expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("key");
});

test("startAppCheck rejects without a site key and can be retried after a failure", async () => {
	const app = newApp();
	await expect(startAppCheck(app, "")).rejects.toThrow(/App Check/);
	initializeAppCheck.mockImplementationOnce(() => {
		throw new Error("boom");
	});
	await expect(startAppCheck(app, "key")).rejects.toThrow("boom");
	await expect(startAppCheck(app, "key")).resolves.toBeUndefined();
});

test("startup in production mode starts App Check and shares it with the adapter path", async () => {
	const app = newApp();
	await startAppCheckAtStartup(app, "key", { dev: false });
	await startAppCheck(app, "key");
	expect(initializeAppCheck).toHaveBeenCalledTimes(1);
});

test("startup does nothing without a site key or in development", async () => {
	await startAppCheckAtStartup(newApp(), "", { dev: false });
	await startAppCheckAtStartup(newApp(), "key", { dev: true });
	expect(initializeAppCheck).not.toHaveBeenCalled();
});

test("a failed startup never throws and warns once", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	initializeAppCheck.mockImplementation(() => {
		throw new Error("recaptcha blocked");
	});
	await expect(
		startAppCheckAtStartup(newApp(), "key", { dev: false }),
	).resolves.toBeUndefined();
	await expect(
		startAppCheckAtStartup(newApp(), "key", { dev: false }),
	).resolves.toBeUndefined();
	expect(warn).toHaveBeenCalledTimes(1);
});

// ── Telling the owner when a client ends up without a token ──────────────────

const instance = { name: "app-check-instance" };
const settle = () => new Promise((resolve) => setTimeout(resolve));

test("a failed start is reported once as `start`, and still never throws", async () => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	initializeAppCheck.mockImplementation(() => {
		throw new Error("recaptcha blocked");
	});
	const onFailure = vi.fn();

	await startAppCheckAtStartup(newApp(), "key", { dev: false, onFailure });
	await startAppCheckAtStartup(newApp(), "key", { dev: false, onFailure });

	expect(onFailure).toHaveBeenCalledExactlyOnceWith("start");
});

test("a token that cannot be obtained is reported as `token`", async () => {
	initializeAppCheck.mockReturnValue(instance);
	getToken.mockRejectedValue(new Error("network"));
	const onFailure = vi.fn();

	await startAppCheckAtStartup(newApp(), "key", { dev: false, onFailure });
	await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith("token"));
});

test("a client that gets its token reports nothing", async () => {
	initializeAppCheck.mockReturnValue(instance);
	getToken.mockResolvedValue({ token: "t" });
	const onFailure = vi.fn();

	await startAppCheckAtStartup(newApp(), "key", { dev: false, onFailure });
	await settle();
	await settle();

	expect(getToken).toHaveBeenCalledWith(instance);
	expect(onFailure).not.toHaveBeenCalled();
});

test("a failing reporter cannot break the startup", async () => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	initializeAppCheck.mockImplementation(() => {
		throw new Error("blocked");
	});
	const onFailure = vi.fn(() => {
		throw new Error("reporter down");
	});

	await expect(
		startAppCheckAtStartup(newApp(), "key", { dev: false, onFailure }),
	).resolves.toBeUndefined();
});

describe("Functions emulator connection", () => {
	beforeEach(() => {
		callable.mockClear();
		httpsCallable.mockClear();
		getFunctions.mockClear();
		connectFunctionsEmulator.mockClear();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	test.each([
		[
			"createCloudAiAdapter",
			(app: FirebaseApp) =>
				createCloudAiAdapter(app, "MARKER_SITE_HU1455").generate({
					parts: [{ text: "hello" }],
				}),
		],
		[
			"createPageReaderAdapter",
			(app: FirebaseApp) =>
				createPageReaderAdapter(app, "MARKER_SITE_HU1455").read(
					"https://example.com",
				),
		],
		[
			"createShareLinkPreviewAdapter",
			(app: FirebaseApp) =>
				createShareLinkPreviewAdapter(app, "MARKER_SITE_HU1455").preview(
					"event-1",
					"MARKER_SHARE_HU1455",
				),
		],
		[
			"createSuggestedInfoAdapter",
			(app: FirebaseApp) =>
				createSuggestedInfoAdapter(app, "MARKER_SITE_HU1455").requestGeneration(
					"event-1",
				),
		],
		[
			"createAdminApiAdapter",
			(app: FirebaseApp) =>
				createAdminApiAdapter(app, "MARKER_SITE_HU1455").listPremium(),
		],
		[
			"createCalendarLinkAdapter",
			(app: FirebaseApp) => createCalendarLinkAdapter(app).status(),
		],
	])(
		"%s connects to localhost on VITE_EMULATOR_FUNCTIONS_PORT when local backends are enabled",
		async (_label, invoke) => {
			vi.stubEnv("DEV", true);
			vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", "5901");
			const app = newApp();

			await invoke(app);

			expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
			expect(connectFunctionsEmulator).toHaveBeenCalledTimes(1);
			expect(connectFunctionsEmulator).toHaveBeenCalledWith(
				functionsByApp.get(app),
				"localhost",
				5901,
			);
			expect(connectFunctionsEmulator.mock.invocationCallOrder[0]).toBeLessThan(
				httpsCallable.mock.invocationCallOrder[0] ?? 0,
			);
		},
	);

	test("connects when VITE_USE_EMULATORS is true in a non-DEV build", async () => {
		vi.stubEnv("DEV", false);
		vi.stubEnv("VITE_USE_EMULATORS", "true");
		vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", "5901");
		const app = newApp();

		await createShareLinkPreviewAdapter(app, "MARKER_SITE_HU1455").preview(
			"event-1",
			"MARKER_SHARE_HU1455",
		);

		expect(connectFunctionsEmulator).toHaveBeenCalledTimes(1);
		expect(connectFunctionsEmulator).toHaveBeenCalledWith(
			functionsByApp.get(app),
			"localhost",
			5901,
		);
	});

	test("connects only once per FirebaseApp across multiple calls and adapters", async () => {
		vi.stubEnv("DEV", true);
		vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", "5901");
		const firstApp = newApp();
		const secondApp = newApp();

		await createShareLinkPreviewAdapter(firstApp, "MARKER_SITE_HU1455").preview(
			"event-1",
			"MARKER_SHARE_HU1455",
		);
		await createCloudAiAdapter(firstApp, "MARKER_SITE_HU1455").generate({
			parts: [{ text: "second" }],
		});
		await createAdminApiAdapter(firstApp, "MARKER_SITE_HU1455").listPremium();
		await createCalendarLinkAdapter(firstApp).status();
		await createShareLinkPreviewAdapter(
			secondApp,
			"MARKER_SITE_HU1455",
		).preview("event-2", "MARKER_SHARE_HU1455");

		expect(connectFunctionsEmulator).toHaveBeenCalledTimes(2);
		expect(connectFunctionsEmulator).toHaveBeenNthCalledWith(
			1,
			functionsByApp.get(firstApp),
			"localhost",
			5901,
		);
		expect(connectFunctionsEmulator).toHaveBeenNthCalledWith(
			2,
			functionsByApp.get(secondApp),
			"localhost",
			5901,
		);
	});

	test.each([
		["unset in dev", true, ""],
		["invalid", true, "not-a-port"],
		["set in production", false, "5901"],
	])("does not connect when the port is %s", async (_label, dev, port) => {
		vi.stubEnv("DEV", dev);
		vi.stubEnv("VITE_USE_EMULATORS", "");
		vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", port);
		const app = newApp();

		await createShareLinkPreviewAdapter(app, "MARKER_SITE_HU1455").preview(
			"event-1",
			"MARKER_SHARE_HU1455",
		);

		expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
		expect(connectFunctionsEmulator).not.toHaveBeenCalled();
	});
});
