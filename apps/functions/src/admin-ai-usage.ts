import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import {
	type CallerAuth,
	type ClaimsLookup,
	requireAdmin,
} from "./admin-guard.js";
import { estimateCost, priceOf } from "./ai-pricing.js";

/** An `aiUsage` document, the fields this reads. */
export interface UsageRow {
	userId: string;
	model: string;
	promptTokenCount: number;
	candidatesTokenCount: number;
	totalTokenCount: number;
}

export interface AdminAiUsageDeps {
	usage: {
		/** Rows created at or after `since`, bounded; `truncated` when cut. */
		since(since: Date): Promise<{ rows: UsageRow[]; truncated: boolean }>;
	};
	getClaims: ClaimsLookup;
	now?: () => Date;
}

export interface UserUsage {
	/** 8-hex-char prefix of SHA-256(uid), like scripts/ai-usage-report.js. */
	user: string;
	deleted: boolean;
	generations: number;
	totalTokens: number;
	/** Estimated USD of the priced generations. */
	cost: number;
	/** Generations whose model has no price: tokens counted, cost not. */
	unpriced: number;
}

export interface AdminAiUsageResult {
	days: number;
	currency: "USD";
	users: UserUsage[];
	pricing: { model: string; priced: boolean; verified: boolean }[];
	/** True when the window held more rows than the read bound. */
	truncated: boolean;
}

export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 90;
const DELETED_LABEL = "deleted accounts";

export function clampDays(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_DAYS;
	return Math.min(MAX_DAYS, Math.max(1, Math.floor(value)));
}

/** Same label as `userLabel` in scripts/ai-usage-report-lib.js. */
function userLabel(userId: string): string {
	return createHash("sha256").update(userId).digest("hex").slice(0, 8);
}

/**
 * Per-user AI usage and estimated cost over the last `days` days (ADR 0025).
 * Admin only; the uid never leaves the server, only its hash prefix.
 */
export async function handleAdminAiUsage(
	request: { auth?: CallerAuth | undefined; data: unknown },
	deps: AdminAiUsageDeps,
): Promise<AdminAiUsageResult> {
	await requireAdmin(request.auth, deps.getClaims);
	const { data } = request;
	if (data !== undefined && data !== null) {
		if (typeof data !== "object" || Array.isArray(data)) {
			throw new HttpsError("invalid-argument", "The request must be an object");
		}
	}
	const days = clampDays(
		(data as Record<string, unknown> | null | undefined)?.["days"],
	);
	const now = (deps.now ?? (() => new Date()))();
	const since = new Date(now.getTime() - days * 86_400_000);

	const { rows, truncated } = await deps.usage.since(since);
	const groups = new Map<string, UserUsage>();
	const models = new Set<string>();
	for (const row of rows) {
		models.add(row.model);
		const deleted = row.userId === "deleted";
		const user = deleted ? DELETED_LABEL : userLabel(row.userId);
		let group = groups.get(user);
		if (!group) {
			group = {
				user,
				deleted,
				generations: 0,
				totalTokens: 0,
				cost: 0,
				unpriced: 0,
			};
			groups.set(user, group);
		}
		group.generations += 1;
		group.totalTokens += row.totalTokenCount;
		const cost = estimateCost({
			model: row.model,
			promptTokens: row.promptTokenCount,
			candidatesTokens: row.candidatesTokenCount,
		});
		if (cost === undefined) group.unpriced += 1;
		else group.cost += cost;
	}
	return {
		days,
		currency: "USD",
		users: [...groups.values()].sort(
			(a, b) => b.cost - a.cost || a.user.localeCompare(b.user),
		),
		pricing: [...models].sort().map((model) => {
			const price = priceOf(model);
			return {
				model,
				priced: price !== undefined,
				verified: price?.verified === true,
			};
		}),
		truncated,
	};
}
