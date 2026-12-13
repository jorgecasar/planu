import type { FirebaseApp } from "firebase/app";
import {
	CloudAiError,
	type CloudAiPort,
} from "../../application/ports/cloud-ai.js";
import { classifyAiFailure } from "../../domain/ai-failure.js";
import { APP_CHECK_SITE_KEY } from "../config.js";

/**
 * One start per app, shared: `initializeAppCheck` throws if it runs twice, and
 * a second caller that arrives while the first is still loading the SDK has to
 * wait for it, not assume it is done. A failure is forgotten so it can retry.
 */
const appCheckStarts = new WeakMap<FirebaseApp, Promise<void>>();

/**
 * Attests the app to Firebase before any call to the cloud function. Loaded here and
 * not at startup: reCAPTCHA is third-party code that only the people who reach
 * the cloud function should pay for. In development a debug token stands in for
 * the attestation, which localhost cannot do.
 */
function startAppCheck(app: FirebaseApp, siteKey: string): Promise<void> {
	if (!siteKey) {
		return Promise.reject(
			new Error("App Check is not configured: the cloud stays closed"),
		);
	}
	const existing = appCheckStarts.get(app);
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
	appCheckStarts.set(app, start);
	start.catch(() => appCheckStarts.delete(app));
	return start;
}

/** Same region as the function (`apps/functions/src/region.ts`). */
const FUNCTIONS_REGION = "europe-west1";

/**
 * `CloudAiPort` over the callable function `generateWithCloudAi`. The SDK is
 * loaded on the first call, and App Check starts first: the function enforces
 * it, and an unattested call is not even attempted.
 */
export function createCloudAiAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): CloudAiPort {
	return {
		async generate(input) {
			try {
				return await generateOnce(app, siteKey, input);
			} catch (cause) {
				throw new CloudAiError(
					classifyAiFailure(cause, globalThis.navigator?.onLine ?? true),
					{ cause },
				);
			}
		},
	};
}

async function generateOnce(
	app: FirebaseApp,
	siteKey: string,
	{ parts, responseSchema }: Parameters<CloudAiPort["generate"]>[0],
): ReturnType<CloudAiPort["generate"]> {
	await startAppCheck(app, siteKey);
	const { getFunctions, httpsCallable } = await import("firebase/functions");
	const call = httpsCallable<
		{ parts: typeof parts; responseSchema?: object },
		Awaited<ReturnType<CloudAiPort["generate"]>>
	>(getFunctions(app, FUNCTIONS_REGION), "generateWithCloudAi");
	const result = await call({
		parts,
		...(responseSchema ? { responseSchema } : {}),
	});
	return result.data;
}
