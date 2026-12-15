import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { type CallerAuth, requireAdmin } from "./admin-guard.js";

export type Claims = Record<string, unknown>;

export interface AuditEntry {
	actorUid: string;
	action: "grant_premium" | "revoke_premium";
	targetUid: string;
	/** `attempted` is written before the change; `failed` if it then threw. */
	outcome: "attempted" | "failed";
	at: Date;
}

export interface AdminSetPremiumDeps {
	accounts: {
		/** Undefined when no account has that email. */
		getUserByEmail(
			email: string,
		): Promise<{ uid: string; customClaims?: Claims | undefined } | undefined>;
		getClaims(uid: string): Promise<Claims | undefined>;
		setClaims(uid: string, claims: Claims): Promise<void>;
	};
	/** Append-only. */
	audit: { append(entry: AuditEntry): Promise<void> };
	now?: () => Date;
}

export interface AdminRequest {
	auth?: CallerAuth | undefined;
	data: unknown;
}

const MAX_EMAIL = 254;
// Deliberately loose: Auth is the judge of what exists, this only bounds input.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Same semantics as `mergePremium` in scripts/set-premium.js: `premium` set or
 * removed, every other claim (`admin` included) kept.
 */
export function mergePremiumClaims(
	claims: Claims | undefined,
	grant: boolean,
): Claims {
	const merged: Claims = { ...claims };
	if (grant) merged["premium"] = true;
	else delete merged["premium"];
	return merged;
}

const invalid = (why: string): HttpsError =>
	new HttpsError("invalid-argument", why);

function parseInput(data: unknown): { email: string; premium: boolean } {
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		throw invalid("The request must be an object");
	}
	const record = data as Record<string, unknown>;
	const keys = Object.keys(record);
	const email = record["email"];
	const premium = record["premium"];
	if (
		keys.length !== 2 ||
		typeof email !== "string" ||
		typeof premium !== "boolean"
	) {
		throw invalid("Expected { email: string, premium: boolean }");
	}
	const normalised = email.trim().toLowerCase();
	if (normalised.length > MAX_EMAIL || !EMAIL_SHAPE.test(normalised)) {
		throw invalid("Not a valid email");
	}
	return { email: normalised, premium };
}

/**
 * Grants or revokes `premium` by email (ADR 0025). The audit record is written
 * BEFORE the change and a failure to write it stops the change: an
 * administrative action that cannot be traced does not happen. The email is
 * never logged or stored in clear.
 */
export async function handleAdminSetPremium(
	request: AdminRequest,
	deps: AdminSetPremiumDeps,
): Promise<{ uid: string; premium: boolean }> {
	const actorUid = await requireAdmin(request.auth, (uid) =>
		deps.accounts.getClaims(uid),
	);
	const { email, premium } = parseInput(request.data);

	const target = await deps.accounts.getUserByEmail(email);
	if (!target) throw new HttpsError("not-found", "No account with that email");

	const entry: Omit<AuditEntry, "outcome"> = {
		actorUid,
		action: premium ? "grant_premium" : "revoke_premium",
		targetUid: target.uid,
		at: (deps.now ?? (() => new Date()))(),
	};
	try {
		await deps.audit.append({ ...entry, outcome: "attempted" });
	} catch (cause) {
		logger.error("admin audit append failed", errorMessage(cause));
		throw new HttpsError("internal", "The change could not be audited");
	}

	// Only `premium` is touched, so no path here can drop an `admin` claim,
	// the caller's own included (self-lockout protection).
	try {
		await deps.accounts.setClaims(
			target.uid,
			mergePremiumClaims(target.customClaims, premium),
		);
	} catch (cause) {
		// Append-only store: the intent stays, a second entry says it failed.
		try {
			await deps.audit.append({ ...entry, outcome: "failed" });
		} catch (auditCause) {
			logger.error(
				"admin audit failure marker failed",
				errorMessage(auditCause),
			);
		}
		throw cause;
	}
	return { uid: target.uid, premium };
}

const errorMessage = (cause: unknown): string =>
	cause instanceof Error ? cause.message : "unknown error";
