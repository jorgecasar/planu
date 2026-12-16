import { expect, test, vi } from "vitest";

vi.hoisted(() => {
	const env = {
		VITE_FIREBASE_API_KEY: "demo-api-key",
		VITE_FIREBASE_AUTH_DOMAIN: "planu-app.firebaseapp.com",
		VITE_FIREBASE_PROJECT_ID: "planu-app",
		VITE_FIREBASE_APP_ID: "1:000000000000:web:0000000000000000000000",
	};
	for (const [name, value] of Object.entries(env)) {
		(import.meta.env as Record<string, string>)[name] = value;
	}
});

const calls: string[] = [];
let release!: () => void;
const gate = new Promise<void>((resolve) => {
	release = resolve;
});
const startAppCheckAtStartup = vi.fn(async () => {
	calls.push("app-check");
	await gate;
});
vi.mock("./app-check.js", () => ({
	startAppCheckAtStartup,
	startAppCheck: vi.fn(),
}));
vi.mock("firebase/auth", async (importOriginal) => {
	const original = await importOriginal<typeof import("firebase/auth")>();
	return {
		...original,
		onAuthStateChanged: vi.fn(() => {
			calls.push("auth");
			return () => {};
		}),
	};
});

await import("./firebase-provider.js");

test("App Check is started before the first Auth call, and not twice", async () => {
	const provider = document.createElement("planu-firebase-provider");
	document.body.append(provider);

	await Promise.resolve();
	expect(calls).toEqual(["app-check"]);

	release();
	await vi.waitFor(() => expect(calls).toEqual(["app-check", "auth"]));
	expect(startAppCheckAtStartup).toHaveBeenCalledTimes(1);
	provider.remove();
});
