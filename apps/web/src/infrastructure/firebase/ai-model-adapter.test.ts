import type { FirebaseApp } from "firebase/app";
import { expect, test, vi } from "vitest";

const initializeAppCheck = vi.fn();
const getGenerativeModel = vi.fn(() => ({
	initializeDeviceModel: vi.fn(),
	generateContent: vi.fn(),
}));
const getAI = vi.fn(() => ({}));
class GoogleAIBackend {}

vi.mock("firebase/app-check", () => ({
	initializeAppCheck,
	ReCaptchaEnterpriseProvider: vi.fn(),
}));
vi.mock("firebase/ai", () => ({ getAI, getGenerativeModel, GoogleAIBackend }));

const { createAiModelAdapter } = await import("./ai-model-adapter.js");

const app = { name: "[DEFAULT]" } as FirebaseApp;

test("the SDK is built on the device only, and App Check is not needed for that", async () => {
	await createAiModelAdapter(app).build({
		mode: "only_on_device",
		inputs: ["text"],
		responseConstraint: {},
	});

	expect(getGenerativeModel).toHaveBeenCalledWith(
		expect.anything(),
		expect.objectContaining({ mode: "only_on_device" }),
	);
	expect(initializeAppCheck).not.toHaveBeenCalled();
});

test("whatever mode the caller asks for, the SDK is built on the device only", async () => {
	getGenerativeModel.mockClear();
	await createAiModelAdapter(app).build({
		// A caller that bypasses the types must not reopen the SDK's cloud fallback.
		mode: "prefer_on_device" as never,
		inputs: ["text"],
		responseConstraint: {},
	});

	expect(getGenerativeModel).toHaveBeenCalledWith(
		expect.anything(),
		expect.objectContaining({ mode: "only_on_device" }),
	);
	expect(initializeAppCheck).not.toHaveBeenCalled();
});
