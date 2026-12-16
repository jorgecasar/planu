import type { FirebaseApp } from "firebase/app";
import { APP_CHECK_SITE_KEY } from "../config.js";

/**
 * One start per app, shared by the app startup and the cloud AI adapter:
 * `initializeAppCheck` throws if it runs twice, and a second caller that
 * arrives while the first is still loading the SDK has to wait for it, not
 * assume it is done. A failure is forgotten so it can retry.
 */
const starts = new WeakMap<FirebaseApp, Promise<void>>();

let warned = false;

/** Test hook: lets the "warn once" guard be exercised more than once. */
export function resetAppCheckWarning(): void {
	warned = false;
}

/**
 * Attests the app to Firebase. The SDK is imported dynamically: reCAPTCHA is
 * third-party code and the SDK must stay out of the startup chunk. In
 * development a debug token stands in for the attestation, which localhost
 * cannot do. Rejects when it cannot start; callers that must stay closed
 * (the cloud AI) rely on that.
 */
export function startAppCheck(
	app: FirebaseApp,
	siteKey: string,
): Promise<void> {
	if (!siteKey) {
		return Promise.reject(
			new Error("App Check is not configured: the cloud stays closed"),
		);
	}
	const existing = starts.get(app);
	if (existing) return existing;

	const start = (async () => {
		if (import.meta.env.DEV) {
			(
				self as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }
			).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
		}
		const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import(
			"firebase/app-check"
		);
		initializeAppCheck(app, {
			provider: new ReCaptchaEnterpriseProvider(siteKey),
			isTokenAutoRefreshEnabled: true,
		});
	})();
	starts.set(app, start);
	start.catch(() => starts.delete(app));
	return start;
}

/**
 * Starts App Check when the app opens, before Auth, Firestore or Storage are
 * used, so every call carries a token and enforcement on those products does
 * not reject the app. It NEVER rejects: with no site key or in development
 * (emulators do not check tokens) it does nothing, and if it cannot start
 * (network, reCAPTCHA blocked) it warns once and the app goes on without a token.
 */
export async function startAppCheckAtStartup(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
	{ dev = import.meta.env.DEV }: { dev?: boolean } = {},
): Promise<void> {
	if (!siteKey || dev) return;
	try {
		await startAppCheck(app, siteKey);
	} catch (cause) {
		if (!warned) {
			warned = true;
			console.warn("App Check could not start; continuing without it", cause);
		}
	}
}
