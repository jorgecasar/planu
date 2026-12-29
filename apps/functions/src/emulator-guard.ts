// Setup file of vitest.emulators.config.ts: it runs before any test file creates
// a firebase-admin app. Without an emulator the Admin SDK talks to the real
// project, and the emulator tests delete data.
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0):\d+$/;

const assertEmulatorHost = (name: string): void => {
	if (!LOCAL_HOST.test(process.env[name] ?? "")) {
		throw new Error(
			`Refusing to run the emulator tests: ${name} must point to a local emulator (host:port). Start them with "firebase emulators:exec".`,
		);
	}
};

assertEmulatorHost("FIRESTORE_EMULATOR_HOST");
assertEmulatorHost("FIREBASE_STORAGE_EMULATOR_HOST");

export {};
