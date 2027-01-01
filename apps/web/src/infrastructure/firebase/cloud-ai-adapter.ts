import type { FirebaseApp } from "firebase/app";
import type { Firestore } from "firebase/firestore";
import {
	CloudAiError,
	type CloudAiPort,
} from "../../application/ports/cloud-ai.js";
import {
	type ErrorReporterPort,
	noopErrorReporter,
} from "../../application/ports/error-reporter.js";
import type {
	PageContent,
	PageReaderPort,
} from "../../application/ports/page-reader.js";
import type {
	ReportProblemPayload,
	ReportProblemPort,
} from "../../application/ports/report-problem.js";
import type {
	ShareLinkPreview,
	ShareLinkPreviewPort,
} from "../../application/ports/share-link-preview.js";
import type { SuggestedInfoPort } from "../../application/ports/suggested-info.js";
import {
	classifyAiFailure,
	isUnexpectedAiFailure,
} from "../../domain/ai-failure.js";
import {
	classifyPageReadError,
	PageReadError,
} from "../../domain/page-read-error.js";
import {
	infoUrlKey,
	parseSuggestedInfo,
	type SuggestedInfo,
} from "../../domain/suggested-info.js";
import { APP_CHECK_SITE_KEY, DATABASE_ID } from "../config.js";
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

/**
 * `PageReaderPort` over the callable `readPageFromUrl`: the server fetches the
 * page and validates the URL. App Check first, SDK loaded on the first read.
 */
export function createPageReaderAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): PageReaderPort {
	return {
		async read(url) {
			try {
				await startAppCheck(app, siteKey);
				const { getFunctions, httpsCallable } = await import(
					"firebase/functions"
				);
				const call = httpsCallable<{ url: string }, PageContent>(
					getFunctions(app, FUNCTIONS_REGION),
					"readPageFromUrl",
				);
				return (await call({ url })).data;
			} catch (cause) {
				const online = globalThis.navigator?.onLine ?? true;
				throw new PageReadError(classifyPageReadError(cause, online), {
					cause,
				});
			}
		},
	};
}

/**
 * `ReportProblemPort` over the callable `reportProblem`. App Check first, SDK
 * loaded on the first send.
 */
export function createReportProblemAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): ReportProblemPort {
	return {
		async send(payload) {
			await startAppCheck(app, siteKey);
			const { getFunctions, httpsCallable } = await import(
				"firebase/functions"
			);
			const call = httpsCallable<ReportProblemPayload>(
				getFunctions(app, FUNCTIONS_REGION),
				"reportProblem",
			);
			try {
				await call(payload);
			} catch (cause) {
				if (!isLimitReached(cause)) throw cause;
				return { kind: "limit-reached" };
			}
			return { kind: "ok" };
		},
	};
}

const isLimitReached = (cause: unknown): boolean =>
	(cause as { code?: unknown } | null)?.code === "functions/resource-exhausted";

/**
 * `ShareLinkPreviewPort` over the callable `previewShareLink`. No sign-in: App
 * Check and the token guard it.
 */
export function createShareLinkPreviewAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): ShareLinkPreviewPort {
	return {
		async preview(eventId, token) {
			await startAppCheck(app, siteKey);
			const { getFunctions, httpsCallable } = await import(
				"firebase/functions"
			);
			const call = httpsCallable<
				{ eventId: string; token: string },
				ShareLinkPreview
			>(getFunctions(app, FUNCTIONS_REGION), "previewShareLink");
			return (await call({ eventId, token })).data;
		},
	};
}

/**
 * `SuggestedInfoPort` over the shared `suggestedInfo` collection and the
 * callable `suggestEventInfo`. The app passes its own `openDb`: Firestore must
 * be started with the local cache options before anyone else asks for it.
 */
export function createSuggestedInfoAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
	openDb: () => Promise<Firestore> = async () =>
		(await import("firebase/firestore")).getFirestore(app, DATABASE_ID),
): SuggestedInfoPort {
	return {
		readCached: (infoUrl) => readSuggestedInfo(openDb, infoUrl),
		async requestGeneration(eventId) {
			await startAppCheck(app, siteKey);
			const { getFunctions, httpsCallable } = await import(
				"firebase/functions"
			);
			await httpsCallable<{ eventId: string }>(
				getFunctions(app, FUNCTIONS_REGION),
				"suggestEventInfo",
			)({ eventId });
		},
	};
}

/** Expired entries count as absent: their deletion is not immediate. */
async function readSuggestedInfo(
	openDb: () => Promise<Firestore>,
	infoUrl: string,
): Promise<SuggestedInfo | null> {
	const key = await infoUrlKey(infoUrl);
	if (key === null) return null;
	const { doc, getDoc, Timestamp } = await import("firebase/firestore");
	const snapshot = await getDoc(doc(await openDb(), "suggestedInfo", key));
	if (!snapshot.exists()) return null;
	const data = snapshot.data();
	const toDate = (value: unknown) =>
		value instanceof Timestamp ? value.toDate() : value;
	const info = parseSuggestedInfo({
		...data,
		updatedAt: toDate(data["updatedAt"]),
		expiresAt: toDate(data["expiresAt"]),
	});
	return info && info.expiresAt.getTime() > Date.now() ? info : null;
}
