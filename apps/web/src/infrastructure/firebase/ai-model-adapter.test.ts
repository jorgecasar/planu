import type { FirebaseApp } from "firebase/app";
import { beforeEach, expect, test, vi } from "vitest";

const initializeAppCheck = vi.fn();
const ReCaptchaEnterpriseProvider = vi.fn(function (
	this: { key: string },
	key,
) {
	this.key = key;
});
const getGenerativeModel = vi.fn(() => ({
	initializeDeviceModel: vi.fn(),
	generateContent: vi.fn(),
}));
const getAI = vi.fn(() => ({}));
class GoogleAIBackend {}

vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	ReCaptchaEnterpriseProvider,
}));
vi.mock("firebase/ai", () => ({ getAI, getGenerativeModel, GoogleAIBackend }));

const { createAiModelAdapter } = await import("./ai-model-adapter.js");
vi.mock("../config.js", () => ({ APP_CHECK_SITE_KEY: "6Lfake-site-key" }));

const app = { name: "[DEFAULT]" } as FirebaseApp;
const request = {
	mode: "prefer_on_device" as const,
	inputs: ["text" as const],
	responseConstraint: {},
};

beforeEach(() => {
	initializeAppCheck.mockClear();
	ReCaptchaEnterpriseProvider.mockClear();
	getAI.mockClear();
});

test("App Check queda inicializado antes de pedir el modelo, con la clave pública del proyecto", async () => {
	await createAiModelAdapter(app).build(request);

	expect(ReCaptchaEnterpriseProvider).toHaveBeenCalledWith("6Lfake-site-key");
	expect(initializeAppCheck).toHaveBeenCalledWith(
		app,
		expect.objectContaining({ isTokenAutoRefreshEnabled: true }),
	);
	expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
		getAI.mock.invocationCallOrder[0] ?? 0,
	);
});

test("construir el modelo dos veces no inicializa App Check dos veces", async () => {
	const adapter = createAiModelAdapter(app);
	await adapter.build(request);
	await adapter.build(request);

	expect(initializeAppCheck.mock.calls.length).toBeLessThanOrEqual(1);
});

test("dos construcciones a la vez esperan a la misma inicialización de App Check", async () => {
	let initialized = false;
	initializeAppCheck.mockImplementationOnce(() => {
		initialized = true;
	});
	const seenByGetAI: boolean[] = [];
	getAI.mockImplementation(() => {
		seenByGetAI.push(initialized);
		return {};
	});
	const adapter = createAiModelAdapter({ name: "concurrent" } as FirebaseApp);

	await Promise.all([adapter.build(request), adapter.build(request)]);

	expect(initializeAppCheck).toHaveBeenCalledTimes(1);
	expect(seenByGetAI).toEqual([true, true]);
	getAI.mockImplementation(() => ({}));
});

test("si la inicialización falla se puede reintentar", async () => {
	initializeAppCheck.mockImplementationOnce(() => {
		throw new Error("recaptcha unavailable");
	});
	const adapter = createAiModelAdapter({ name: "retry" } as FirebaseApp);

	await expect(adapter.build(request)).rejects.toThrow("recaptcha unavailable");
	await expect(adapter.build(request)).resolves.toBeDefined();
	expect(initializeAppCheck).toHaveBeenCalledTimes(2);
});

test("en el dispositivo no se arranca App Check: no hay llamada a la nube que atestiguar", async () => {
	await createAiModelAdapter({ name: "device" } as FirebaseApp).build({
		...request,
		mode: "only_on_device",
	});

	expect(initializeAppCheck).not.toHaveBeenCalled();
});

test("sin clave del sitio la nube no se abre: falla cerrado, no sin atestación", async () => {
	const adapter = createAiModelAdapter({ name: "nokey" } as FirebaseApp, "");

	await expect(adapter.build(request)).rejects.toThrow(/App Check/);
	expect(getAI).not.toHaveBeenCalled();
});
