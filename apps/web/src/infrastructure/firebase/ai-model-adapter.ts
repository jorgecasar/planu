import type { FirebaseApp } from "firebase/app";
import type { AiModelPort } from "../../application/ports/ai-model.js";
import { toSdkParts } from "../ai-parts.js";
import { APP_CHECK_SITE_KEY } from "../config.js";

/**
 * One start per app, shared: `initializeAppCheck` throws if it runs twice, and
 * a second caller that arrives while the first is still loading the SDK has to
 * wait for it, not assume it is done. A failure is forgotten so it can retry.
 */
const appCheckStarts = new WeakMap<FirebaseApp, Promise<void>>();

/**
 * Attests the app to Firebase before any call to the model. Loaded here and
 * not at startup: reCAPTCHA is third-party code that only the people who reach
 * the cloud model should pay for. In development a debug token stands in for
 * the attestation, which localhost cannot do.
 */
function startAppCheck(app: FirebaseApp, siteKey: string): Promise<void> {
	if (!siteKey) {
		return Promise.reject(
			new Error("App Check is not configured: the cloud model stays closed"),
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

/**
 * `AiModelPort` over Firebase AI Logic in hybrid mode. No `inCloudParams`
 * on purpose: see `createAiModelSession()`.
 */
export function createAiModelAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): AiModelPort {
	return {
		async build({ mode, inputs, responseConstraint }) {
			// Dynamic import: the AI SDK weighs hundreds of kB and most sessions
			// never use it. It must not be part of the startup bundle.
			// Only a cloud-capable mode calls Google's servers: nothing to attest
			// when the model runs on the device.
			if (mode !== "only_on_device") await startAppCheck(app, siteKey);
			const { getAI, getGenerativeModel, GoogleAIBackend } = await import(
				"firebase/ai"
			);
			const ai = getAI(app, { backend: new GoogleAIBackend() });
			const model = getGenerativeModel(ai, {
				mode,
				onDeviceParams: {
					createOptions: {
						expectedInputs: inputs.map((type) => ({ type })),
					},
					promptOptions: { responseConstraint },
				},
			});
			return {
				initializeDeviceModel: (onProgress) =>
					model.initializeDeviceModel(onProgress),
				generateContent: ({ contents }) =>
					model.generateContent({
						contents: contents.map(({ role, parts }) => ({
							role,
							parts: toSdkParts(parts),
						})),
					}),
			};
		},
	};
}
