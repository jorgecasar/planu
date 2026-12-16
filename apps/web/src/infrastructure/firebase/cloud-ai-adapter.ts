import type { FirebaseApp } from "firebase/app";
import {
	CloudAiError,
	type CloudAiPort,
} from "../../application/ports/cloud-ai.js";
import {
	type ErrorReporterPort,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import {
	classifyAiFailure,
	isUnexpectedAiFailure,
} from "../../domain/ai-failure.js";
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
	reporter: ErrorReporterPort = noopErrorReporter,
): CloudAiPort {
	return {
		async generate(input) {
			try {
				return await generateOnce(app, siteKey, input);
			} catch (cause) {
				const reason = classifyAiFailure(
					cause,
					globalThis.navigator?.onLine ?? true,
				);
				// Only the unexpected ones: quota, permission or blocked content
				// are normal outcomes the person is told about.
				if (isUnexpectedAiFailure(reason)) reporter.report(cause, "cloud-ai");
				throw new CloudAiError(reason, { cause });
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
