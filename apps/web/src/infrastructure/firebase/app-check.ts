import type { FirebaseApp } from "firebase/app";
import type { AppCheck } from "firebase/app-check";
import type { Functions } from "firebase/functions";
import {
	APP_CHECK_SITE_KEY,
	functionsEmulatorPort,
	localBackends,
} from "../config.js";

/** Same region as the functions (`apps/functions/src/region.ts`). */
export const FUNCTIONS_REGION = "europe-west1";

/** `connectFunctionsEmulator` must run once per instance, before any call. */
const connected = new WeakSet<Functions>();

/**
 * The app's Functions, for the callables that enforce App Check. The SDK loads
 * on demand; with local backends it points at the emulator, if one has a port.
 */
export async function loadFunctions(app: FirebaseApp) {
	const sdk = await import("firebase/functions");
	const functions = sdk.getFunctions(app, FUNCTIONS_REGION);
	const port = localBackends() ? functionsEmulatorPort() : undefined;
	if (port !== undefined && !connected.has(functions)) {
		sdk.connectFunctionsEmulator(functions, "localhost", port);
		connected.add(functions);
	}
	return { functions, httpsCallable: sdk.httpsCallable };
}

/**
 * One start per app, shared by the app startup and the cloud AI adapter:
 * `initializeAppCheck` throws if it runs twice, and a second caller that
 * arrives while the first is still loading the SDK has to wait for it, not
 * assume it is done. A failure is forgotten so it can retry.
 */
const starts = new WeakMap<FirebaseApp, Promise<void>>();

/** The live instance of each app, kept to ask it for a token later. */
const instances = new WeakMap<FirebaseApp, AppCheck>();

let warned = false;
const reported = new Set<AppCheckFailure>();

/** Why a client ends up with no App Check token. */
export type AppCheckFailure = "start" | "token";

/** Test hook: lets the "warn once" guard be exercised more than once. */
export function resetAppCheckWarning(): void {
	warned = false;
	reported.clear();
}

/** Each reason goes out once per session, and a reporter that throws is ignored. */
function report(
	reason: AppCheckFailure,
	onFailure: ((reason: AppCheckFailure) => void) | undefined,
): void {
	if (!onFailure || reported.has(reason)) return;
	reported.add(reason);
	try {
		onFailure(reason);
	} catch {
		// Reporting must never break the start it observes.
	}
}

/**
 * Asks once for a token, to learn whether this client will have one. The SDK
 * keeps it, so the first real request reuses it: no extra round trip. Never
 * throws and never delays anything: it runs after the start has resolved.
 */
async function probeToken(
	app: FirebaseApp,
	onFailure: ((reason: AppCheckFailure) => void) | undefined,
): Promise<void> {
	const appCheck = instances.get(app);
	if (!appCheck) return;
	try {
		const { getToken } = await import("firebase/app-check");
		// The public `getToken` rejects when no token can be had (throttled,
		// reCAPTCHA blocked or refused), so a rejection is the signal.
		await getToken(appCheck);
	} catch {
		report("token", onFailure);
	}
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
		if (localBackends()) {
			(
				self as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }
			).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
		}
		const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import(
			"firebase/app-check"
		);
		const appCheck = initializeAppCheck(app, {
			provider: new ReCaptchaEnterpriseProvider(siteKey),
			isTokenAutoRefreshEnabled: true,
		});
		if (appCheck) instances.set(app, appCheck);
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
 * `onFailure` hears, once per reason, that this client has no token because the
 * start failed (`start`) or because the token could not be obtained (`token`).
 */
export async function startAppCheckAtStartup(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
	{
		dev = localBackends(),
		onFailure,
	}: { dev?: boolean; onFailure?: (reason: AppCheckFailure) => void } = {},
): Promise<void> {
	if (!siteKey || dev) return;
	try {
		await startAppCheck(app, siteKey);
		void probeToken(app, onFailure);
	} catch (cause) {
		report("start", onFailure);
		if (!warned) {
			warned = true;
			console.warn("App Check could not start; continuing without it", cause);
		}
	}
}
