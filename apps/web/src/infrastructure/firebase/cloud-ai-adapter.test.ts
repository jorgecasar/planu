import type { FirebaseApp } from "firebase/app";
import { beforeEach, expect, test, vi } from "vitest";

const initializeAppCheck = vi.fn();
const ReCaptchaEnterpriseProvider = vi.fn(function (
	this: { key: string },
	key,
) {
	this.key = key;
});
const callable = vi.fn(async (_data: unknown) => ({
	data: {
		text: "{}",
		usage: {
			model: "gemini-2.5-flash-lite",
			promptTokenCount: 1,
			candidatesTokenCount: 2,
			totalTokenCount: 3,
		},
	},
}));
const httpsCallable = vi.fn((..._args: unknown[]) => callable);
const getFunctions = vi.fn((..._args: unknown[]) => ({}));

vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	ReCaptchaEnterpriseProvider,
}));
vi.mock("firebase/functions", () => ({ getFunctions, httpsCallable }));
vi.mock("../config.js", () => ({
	APP_CHECK_SITE_KEY: "6Lfake-site-key",
	localBackends: () => true,
}));

const { createCloudAiAdapter } = await import("./cloud-ai-adapter.js");
const { CloudAiError } = await import("../../application/ports/cloud-ai.js");

const app = { name: "[DEFAULT]" } as FirebaseApp;
const input = { parts: [{ text: "hola" }], responseSchema: { type: "object" } };

beforeEach(() => {
	initializeAppCheck.mockClear();
	ReCaptchaEnterpriseProvider.mockClear();
	callable.mockClear();
	getFunctions.mockClear();
	httpsCallable.mockClear();
});

test("App Check is started before the call, with the project's public key", async () => {
	await createCloudAiAdapter(app).generate(input);

	expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("6Lfake-site-key");
	expect(initializeAppCheck).toHaveBeenCalledWith(
		app,
		expect.objectContaining({ isTokenAutoRefreshEnabled: true }),
	);
	expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
		callable.mock.invocationCallOrder[0] ?? 0,
	);
});

test("calls generateWithCloudAi in europe-west1 and returns what it answers", async () => {
	const result = await createCloudAiAdapter({
		name: "r",
	} as FirebaseApp).generate(input);

	expect(getFunctions).toHaveBeenCalledWith(expect.anything(), "europe-west1");
	expect(httpsCallable).toHaveBeenCalledWith(
		expect.anything(),
		"generateWithCloudAi",
	);
	expect(callable).toHaveBeenCalledWith({
		parts: input.parts,
		responseSchema: input.responseSchema,
	});
	expect(result.text).toBe("{}");
	expect(result.usage.totalTokenCount).toBe(3);
});

test("no schema is sent when none is given", async () => {
	await createCloudAiAdapter({ name: "s" } as FirebaseApp).generate({
		parts: input.parts,
	});
	expect(callable).toHaveBeenCalledWith({ parts: input.parts });
});

test("App Check is started once for concurrent calls and reused afterwards", async () => {
	let initialized = false;
	initializeAppCheck.mockImplementationOnce(() => {
		initialized = true;
	});
	const seen: boolean[] = [];
	callable.mockImplementation(async () => {
		seen.push(initialized);
		return { data: { text: "", usage: {} as never } };
	});
	const adapter = createCloudAiAdapter({ name: "concurrent" } as FirebaseApp);

	await Promise.all([adapter.generate(input), adapter.generate(input)]);
	await adapter.generate(input);

	expect(initializeAppCheck).toHaveBeenCalledTimes(1);
	expect(seen).toEqual([true, true, true]);
});

test("if starting App Check fails it can be retried", async () => {
	initializeAppCheck.mockImplementationOnce(() => {
		throw new Error("recaptcha unavailable");
	});
	const adapter = createCloudAiAdapter({ name: "retry" } as FirebaseApp);

	await expect(adapter.generate(input)).rejects.toMatchObject({
		cause: { message: "recaptcha unavailable" },
	});
	await expect(adapter.generate(input)).resolves.toBeDefined();
	expect(initializeAppCheck).toHaveBeenCalledTimes(2);
});

test("without a site key the cloud stays closed: fail closed, no unattested call", async () => {
	callable.mockClear();
	const adapter = createCloudAiAdapter({ name: "nokey" } as FirebaseApp, "");

	await expect(adapter.generate(input)).rejects.toMatchObject({
		reason: "app-check",
		cause: { message: expect.stringMatching(/App Check/) },
	});
	expect(callable).not.toHaveBeenCalled();
});

test.each([
	["functions/unauthenticated", "signed-out"],
	["functions/permission-denied", "not-allowed"],
	["functions/resource-exhausted", "daily-cap"],
	["functions/invalid-argument", "too-large"],
	["functions/internal", "service"],
])(
	"a %s failure keeps the original error and carries reason %s",
	async (code, reason) => {
		const original = Object.assign(new Error("server said no"), { code });
		callable.mockRejectedValueOnce(original);

		const error = await createCloudAiAdapter({
			name: `r-${code}`,
		} as FirebaseApp)
			.generate(input)
			.catch((e: unknown) => e);

		expect(error).toBeInstanceOf(CloudAiError);
		expect(error).toMatchObject({ reason, cause: original });
	},
);

test("a failed fetch while offline is reported as offline", async () => {
	const original = new TypeError("Failed to fetch");
	callable.mockRejectedValueOnce(original);
	vi.stubGlobal("navigator", { onLine: false });
	try {
		const error = await createCloudAiAdapter({ name: "off" } as FirebaseApp)
			.generate(input)
			.catch((e: unknown) => e);
		expect(error).toMatchObject({ reason: "offline", cause: original });
	} finally {
		vi.unstubAllGlobals();
	}
});

test.each([
	["functions/internal", true],
	["functions/unavailable", true],
	["functions/unknown", true],
	["functions/resource-exhausted", false],
	["functions/permission-denied", false],
	["functions/failed-precondition", false],
	["functions/unauthenticated", false],
])("reports %s to the error reporter: %s", async (code, reported) => {
	const reporter = { report: vi.fn() };
	callable.mockRejectedValueOnce(Object.assign(new Error("x"), { code }));

	await createCloudAiAdapter(
		{ name: `rep-${code}` } as FirebaseApp,
		"6Lfake-site-key",
		reporter,
	)
		.generate(input)
		.catch(() => {});

	if (reported)
		expect(reporter.report).toHaveBeenCalledWith(expect.any(Error), "cloud-ai");
	else expect(reporter.report).not.toHaveBeenCalled();
});
