import type { FirebaseApp } from "firebase/app";
import { beforeEach, expect, test, vi } from "vitest";

const initializeAppCheck = vi.fn();
const ReCaptchaEnterpriseProvider = vi.fn(function (this: object) {});
const callable = vi.fn(
	async (_data: unknown): Promise<{ data: unknown }> => ({
		data: {},
	}),
);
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
	functionsEmulatorPort: () => undefined,
}));

const { createAdminApiAdapter } = await import("./admin-api-adapter.js");
const { AdminApiError } = await import("../../application/ports/admin-api.js");

const app = { name: "[DEFAULT]" } as FirebaseApp;

beforeEach(() => {
	callable.mockReset();
	callable.mockResolvedValue({ data: {} });
	httpsCallable.mockClear();
	getFunctions.mockClear();
	initializeAppCheck.mockClear();
});

test("setPremium calls adminSetPremium in europe-west1 after App Check starts", async () => {
	callable.mockResolvedValue({ data: { uid: "x", premium: true } });

	const result = await createAdminApiAdapter(app).setPremium("a@b.es", true);

	expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
	expect(httpsCallable).toHaveBeenCalledWith(
		expect.anything(),
		"adminSetPremium",
	);
	expect(callable).toHaveBeenCalledWith({ email: "a@b.es", premium: true });
	expect(initializeAppCheck.mock.invocationCallOrder[0]).toBeLessThan(
		callable.mock.invocationCallOrder[0] ?? 0,
	);
	expect(result).toEqual({ premium: true });
});

test("aiUsage calls adminAiUsage with the window and returns the report", async () => {
	const report = {
		days: 7,
		currency: "USD",
		users: [],
		pricing: [],
		truncated: false,
	};
	callable.mockResolvedValue({ data: report });

	await expect(createAdminApiAdapter(app).aiUsage(7)).resolves.toEqual(report);
	expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), "adminAiUsage");
	expect(callable).toHaveBeenCalledWith({ days: 7 });
});

test("listPremium calls adminListPremium after App Check starts and returns the accounts", async () => {
	const accounts = [{ uid: "u1", email: "a@b.es", displayName: "Ana" }];
	callable.mockResolvedValue({ data: accounts });

	await expect(createAdminApiAdapter(app).listPremium()).resolves.toEqual(
		accounts,
	);
	expect(getFunctions).toHaveBeenCalledWith(app, "europe-west1");
	expect(httpsCallable).toHaveBeenCalledWith(
		expect.anything(),
		"adminListPremium",
	);
});

test("listPremium failures are classified like the other calls", async () => {
	callable.mockRejectedValue(
		Object.assign(new Error("x"), { code: "functions/permission-denied" }),
	);
	await expect(createAdminApiAdapter(app).listPremium()).rejects.toMatchObject({
		reason: "not-allowed",
	});
});

test.each([
	["functions/not-found", "not-found"],
	["functions/invalid-argument", "invalid"],
	["functions/permission-denied", "not-allowed"],
	["functions/unauthenticated", "signed-out"],
	["functions/unavailable", "service"],
	["functions/internal", "service"],
	["functions/whatever", "unknown"],
	["toString", "unknown"],
	["constructor", "unknown"],
	["__proto__", "unknown"],
])("%s becomes the reason %s and keeps the cause", async (code, reason) => {
	const cause = Object.assign(new Error("x"), { code });
	callable.mockRejectedValue(cause);

	const error = await createAdminApiAdapter(app)
		.aiUsage(30)
		.catch((e: unknown) => e);

	expect(error).toBeInstanceOf(AdminApiError);
	expect(error).toMatchObject({ reason, cause });
});
