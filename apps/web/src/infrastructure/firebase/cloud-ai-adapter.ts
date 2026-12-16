import type { FirebaseApp } from "firebase/app";
import {
	CloudAiError,
	type CloudAiPort,
} from "../../application/ports/cloud-ai.js";
import { classifyAiFailure } from "../../domain/ai-failure.js";
import { APP_CHECK_SITE_KEY } from "../config.js";
import { startAppCheck } from "./app-check.js";

/** Same region as the function (`apps/functions/src/region.ts`). */
const FUNCTIONS_REGION = "europe-west1";

/**
 * `CloudAiPort` over the callable function `generateWithCloudAi`. The SDK is
 * loaded on the first call, and App Check (shared start, see `app-check.ts`) is awaited first: the function enforces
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
