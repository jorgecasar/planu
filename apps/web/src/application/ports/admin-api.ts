import { createContext } from "@lit/context";

/** One user's row of the AI usage report. `user` is a hash, never a uid. */
export interface AdminUserUsage {
	user: string;
	deleted: boolean;
	generations: number;
	totalTokens: number;
	/** Estimated USD of the priced generations. */
	cost: number;
	/** Generations whose model has no price: tokens counted, cost not. */
	unpriced: number;
}

export interface AdminAiUsage {
	days: number;
	currency: string;
	users: AdminUserUsage[];
	pricing: { model: string; priced: boolean; verified: boolean }[];
	/** The window held more rows than the server reads: totals are partial. */
	truncated: boolean;
}

/** An account that has the `premium` claim. */
export interface PremiumAccount {
	uid: string;
	email: string;
	displayName?: string;
	lastSignInTime?: string;
}

/**
 * What the admin panel needs from the server (ADR 0025). The operations are
 * callable functions that only accept accounts with the `admin` claim.
 * Failures reject with `AdminApiError`.
 */
export interface AdminApiPort {
	/** Grants or revokes the `premium` claim of the account with that email. */
	setPremium(email: string, premium: boolean): Promise<{ premium: boolean }>;
	/** Per-user AI usage and estimated cost over the last `days` days. */
	aiUsage(days: number): Promise<AdminAiUsage>;
	/** The accounts that are premium now, sorted by email. */
	listPremium(): Promise<readonly PremiumAccount[]>;
}

export const adminApiContext = createContext<AdminApiPort | undefined>(
	Symbol("planu-admin-api"),
);

export type AdminFailureReason =
	| "not-found"
	| "invalid"
	| "not-allowed"
	| "signed-out"
	| "offline"
	| "service"
	| "unknown";

/** A failed admin call with a stable `reason` for the UI; the cause is kept. */
export class AdminApiError extends Error {
	readonly reason: AdminFailureReason;
	constructor(reason: AdminFailureReason, options: { cause: unknown }) {
		super(`Admin call failed: ${reason}`, options);
		this.name = "AdminApiError";
		this.reason = reason;
	}
}
