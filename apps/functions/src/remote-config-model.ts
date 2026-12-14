import { logger } from "firebase-functions";
import {
	DEFAULT_LIMITS,
	LIMITS_PARAMETER,
	type Limits,
	parseLimits,
} from "./cloud-ai-limits.js";
import {
	CATALOG_PARAMETER,
	FALLBACK_PARAMETER,
	MODEL_PARAMETER,
	type ModelPlan,
	planModels,
} from "./cloud-ai-model.js";

/**
 * Who decides the model of a generation. Never throws; undefined means no
 * model is available (nothing valid configured, or Remote Config unreadable
 * with no last good template).
 */
export interface ModelSource {
	modelFor(uid: string): Promise<ModelPlan | undefined>;
	/** The per-window limits; the safe defaults when Remote Config has none. */
	limits(uid: string): Promise<Limits>;
}

/** The part of the SDK's `ServerTemplate` this adapter uses. */
export interface ServerTemplateLike {
	load(): Promise<void>;
	evaluate(context: { randomizationId: string; uid: string }): {
		getString(key: string): string;
	};
}

export interface RemoteConfigModelOptions {
	template: ServerTemplateLike;
	now?: () => number;
	/** Refresh at most this often. Default 5 minutes. */
	refreshMs?: number;
	/** A load that takes longer is given up. Default 2 seconds. */
	loadTimeoutMs?: number;
	/** After a failed load, wait this long before trying again. Default 1 minute. */
	retryMs?: number;
	/** At most one warning per this time. Default 1 minute. */
	warnEveryMs?: number;
}

const MINUTE = 60_000;

/**
 * Reads the model and the catalog from a Remote Config SERVER template (ADR
 * 0026). The evaluation is local: `randomizationId` is only the hashing seed
 * of the percent conditions, so the same uid always gets the same variant.
 * The uid also goes as the custom signal `uid`, so a condition ("uid is
 * one of …") can give one account its own model or limits (ADR 0027). In
 * the SDK every top-level key of the context is a custom signal, which
 * `remote-config-custom-signal.test.ts` checks against the real evaluator.
 *
 * Only the first load makes a request wait (at most `loadTimeoutMs`). Later
 * refreshes run in the background and the last good template keeps serving.
 */
export function createRemoteConfigModelSource(
	options: RemoteConfigModelOptions,
): ModelSource {
	const { template } = options;
	const now = options.now ?? Date.now;
	const refreshMs = options.refreshMs ?? 5 * MINUTE;
	const loadTimeoutMs = options.loadTimeoutMs ?? 2_000;
	const retryMs = options.retryMs ?? MINUTE;
	const warnEveryMs = options.warnEveryMs ?? MINUTE;

	let loaded = false;
	let nextAttemptAt = Number.NEGATIVE_INFINITY;
	let inFlight: Promise<void> | undefined;
	let lastWarnAt = Number.NEGATIVE_INFINITY;

	const warn = (message: string): void => {
		if (now() - lastWarnAt < warnEveryMs) return;
		lastWarnAt = now();
		// No user data, and not the error object either: only its kind.
		logger.warn(message);
	};

	function refresh(): Promise<void> {
		if (inFlight) return inFlight;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("timeout")), loadTimeoutMs);
		});
		inFlight = Promise.race([template.load(), timeout])
			.then(() => {
				loaded = true;
				nextAttemptAt = now() + refreshMs;
			})
			.catch((error: unknown) => {
				nextAttemptAt = now() + retryMs;
				const kind = error instanceof Error ? error.message : "unknown";
				warn(
					loaded
						? `Remote Config refresh failed (${kind}); keeping the last template`
						: `Remote Config unavailable (${kind}); no model available`,
				);
			})
			.finally(() => {
				if (timer) clearTimeout(timer);
				inFlight = undefined;
			});
		return inFlight;
	}

	return {
		async limits(uid) {
			try {
				if (now() >= nextAttemptAt) {
					const pending = refresh();
					if (!loaded) await pending;
				}
				if (!loaded) return { ...DEFAULT_LIMITS };
				const config = template.evaluate({ randomizationId: uid, uid });
				return parseLimits(config.getString(LIMITS_PARAMETER));
			} catch {
				return { ...DEFAULT_LIMITS };
			}
		},
		async modelFor(uid) {
			try {
				if (now() >= nextAttemptAt) {
					const pending = refresh();
					// Only the very first load is waited for.
					if (!loaded) await pending;
				}
				if (!loaded) return undefined;
				const config = template.evaluate({ randomizationId: uid, uid });
				const plan = planModels(
					config.getString(MODEL_PARAMETER),
					config.getString(FALLBACK_PARAMETER),
					config.getString(CATALOG_PARAMETER),
				);
				if (!plan) warn("Remote Config has no valid cloud AI model configured");
				return plan;
			} catch {
				warn("Remote Config evaluation failed; no model available");
				return undefined;
			}
		},
	};
}
