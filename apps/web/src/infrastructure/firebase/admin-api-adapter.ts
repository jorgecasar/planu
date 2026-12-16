import type { FirebaseApp } from "firebase/app";
import {
	type AdminAiUsage,
	AdminApiError,
	type AdminApiPort,
	type AdminFailureReason,
	type PremiumAccount,
} from "../../application/ports/admin-api.js";
import { APP_CHECK_SITE_KEY } from "../config.js";
import { startAppCheck } from "./app-check.js";

/** Same region as the functions (`apps/functions/src/region.ts`). */
const FUNCTIONS_REGION = "europe-west1";

const BY_CODE: Record<string, AdminFailureReason> = {
	"functions/not-found": "not-found",
	"functions/invalid-argument": "invalid",
	"functions/permission-denied": "not-allowed",
	"functions/unauthenticated": "signed-out",
	"functions/unavailable": "service",
	"functions/internal": "service",
	"functions/deadline-exceeded": "service",
};

function classify(cause: unknown): AdminFailureReason {
	const code = (cause as { code?: unknown } | null)?.code;
	if (typeof code === "string" && Object.hasOwn(BY_CODE, code)) {
		return BY_CODE[code] as AdminFailureReason;
	}
	return globalThis.navigator?.onLine === false ? "offline" : "unknown";
}

/**
 * `AdminApiPort` over the callables `adminSetPremium`, `adminAiUsage` and `adminListPremium`
 * (ADR 0025). The SDK loads on the first call, after App Check starts: both
 * functions enforce it.
 */
export function createAdminApiAdapter(
	app: FirebaseApp,
	siteKey: string = APP_CHECK_SITE_KEY,
): AdminApiPort {
	async function call<Req, Res>(name: string, data: Req): Promise<Res> {
		try {
			await startAppCheck(app, siteKey);
			const { getFunctions, httpsCallable } = await import(
				"firebase/functions"
			);
			const callable = httpsCallable<Req, Res>(
				getFunctions(app, FUNCTIONS_REGION),
				name,
			);
			return (await callable(data)).data;
		} catch (cause) {
			throw new AdminApiError(classify(cause), { cause });
		}
	}

	return {
		async setPremium(email, premium) {
			const result = await call<
				{ email: string; premium: boolean },
				{ premium: boolean }
			>("adminSetPremium", { email, premium });
			return { premium: result.premium };
		},
		aiUsage: (days) =>
			call<{ days: number }, AdminAiUsage>("adminAiUsage", { days }),
		listPremium: () =>
			call<Record<string, never>, readonly PremiumAccount[]>(
				"adminListPremium",
				{},
			),
	};
}
