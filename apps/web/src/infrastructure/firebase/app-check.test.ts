import type { FirebaseApp } from "firebase/app";
import { beforeEach, expect, test, vi } from "vitest";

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

const { startAppCheck, startAppCheckAtStartup, resetAppCheckWarning } =
	await import("./app-check.js");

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
