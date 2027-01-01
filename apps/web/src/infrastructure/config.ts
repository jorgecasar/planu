/** A usable TCP port, or `undefined`. */
function parsePort(value: unknown): number | undefined {
	const port = Number(value);
	const valid = Number.isInteger(port) && port >= 1 && port <= 65_535;
	return valid ? port : undefined;
}

/**
 * Port of the Functions emulator. No default: only the end-to-end tests start
 * one, so without a valid port the app keeps calling the deployed functions.
 */
export function functionsEmulatorPort(): number | undefined {
	return parsePort(import.meta.env["VITE_EMULATOR_FUNCTIONS_PORT"]);
}

/**
 * The client configuration the Firebase SDK expects, declared here so this
 * file does not import the SDK and stays outside the Firebase boundary. It is
 * structurally the same as `FirebaseOptions` from `firebase/app`, so it can be
 * handed straight to `initializeApp`.
 */
export interface FirebaseClientConfig {
	apiKey?: string;
	authDomain?: string;
	projectId?: string;
	storageBucket?: string;
	messagingSenderId?: string;
	appId?: string;
	measurementId?: string;
}

/**
 * This project's Firestore database is NOT the `(default)` one.
 * Without this identifier the SDK reads from a database that does not exist.
 */
export const DATABASE_ID = "planu";

/**
 * Public site key of the reCAPTCHA Enterprise key App Check uses to attest the
 * web app (project planu-app, domains planu-app.web.app,
 * planu-app.firebaseapp.com and localhost). Not a secret, but it follows the
 * rest of the client configuration: it comes from the environment (the
 * `VITE_APP_CHECK_SITE_KEY` repository variable in the deploy), not from code.
 * Empty means App Check is not configured, and the cloud model stays closed.
 */
export const APP_CHECK_SITE_KEY: string =
	(import.meta.env["VITE_APP_CHECK_SITE_KEY"] as string | undefined) ?? "";

/**
 * Client configuration, read from .env.local (not versioned).
 *
 * Locally, `.env.example` already holds the values for the emulators (project
 * `demo-planu`, ADR 0043). The production values are set by the CI deploy.
 *
 * They are not secrets —they travel in the client bundle— but they are not
 * versioned so that each environment points to its own project.
 */
export const firebaseConfig: FirebaseClientConfig = {
	apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
	authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
	projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
	storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
	messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
	appId: import.meta.env.VITE_FIREBASE_APP_ID,
	// Spread and not a plain key: with `exactOptionalPropertyTypes`, assigning
	// `undefined` to an optional property is a different (rejected) thing from
	// omitting the key entirely. Without an env value the key doesn't exist at
	// all, same as `initAnalytics()` (T31, ADR 0009) skipping itself — the repo
	// works with no Analytics account configured, same as `VITE_SENTRY_DSN`.
	...(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
		? { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID }
		: {}),
};

function emulatorPort(value: unknown, fallback: number): number {
	if (value === undefined || value === "") return fallback;
	const port = parsePort(value);
	if (port === undefined) {
		throw new Error(`Invalid emulator port: ${String(value)}`);
	}
	return port;
}

/**
 * Emulator ports. The defaults must match firebase.json; the end-to-end tests
 * override them with the ones in firebase.e2e.json.
 *
 * Firestore does not use the default 8080, nor Hosting the default 5000: on
 * macOS 5000 is taken by the system's AirPlay receiver, and 8080 is usually
 * taken too.
 */
export const EMULATORS = {
	auth: emulatorPort(import.meta.env["VITE_EMULATOR_AUTH_PORT"], 9099),
	firestore: emulatorPort(
		import.meta.env["VITE_EMULATOR_FIRESTORE_PORT"],
		8181,
	),
	storage: emulatorPort(import.meta.env["VITE_EMULATOR_STORAGE_PORT"], 9199),
} as const;

/**
 * Whether Auth, Firestore and Storage talk to the local emulators, with no App
 * Check and no observability: the dev server always does; a production build
 * only when it was made on purpose for the end-to-end tests that need the real
 * service worker (`VITE_USE_EMULATORS=true`, set only by `playwright.config.ts`
 * and checked by an arch test: it must never reach a deployed build).
 */
export function localBackends(): boolean {
	// Typed here, not in `vite-env.d.ts`: it is a build switch, not configuration.
	const flag = (import.meta.env as { VITE_USE_EMULATORS?: string })
		.VITE_USE_EMULATORS;
	return import.meta.env.DEV || flag === "true";
}
