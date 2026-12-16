import { logger } from "firebase-functions";
import {
	type CallerAuth,
	type ClaimsLookup,
	requireAdmin,
} from "./admin-guard.js";

/** Users per `listUsers` page: the Admin SDK maximum. */
export const PAGE_SIZE = 1000;
/**
 * Hard cap of pages read (10 000 accounts). Past it the list is partial and
 * only a warning with the cap is logged; ADR 0025 documents the limit.
 */
export const MAX_PAGES = 10;

export interface AccountRecord {
	uid: string;
	email?: string | undefined;
	displayName?: string | undefined;
	lastSignInTime?: string | undefined;
	customClaims?: Record<string, unknown> | undefined;
}

export interface AccountPage {
	users: AccountRecord[];
	nextPageToken?: string | undefined;
}

export interface AdminListPremiumDeps {
	accounts: {
		listPage(
			pageToken: string | undefined,
			pageSize: number,
		): Promise<AccountPage>;
	};
	getClaims: ClaimsLookup;
}

export interface PremiumAccount {
	uid: string;
	email: string;
	displayName?: string;
	lastSignInTime?: string;
}

/**
 * Accounts whose `premium` claim is `true`, sorted by email (ADR 0025). Admin
 * only. A read: like `adminAiUsage` it is not audited. Emails and uids are
 * returned to the admin but never logged; only the count is.
 */
export async function handleAdminListPremium(
	request: { auth?: CallerAuth | undefined; data: unknown },
	deps: AdminListPremiumDeps,
): Promise<PremiumAccount[]> {
	await requireAdmin(request.auth, deps.getClaims);

	const found: PremiumAccount[] = [];
	let pageToken: string | undefined;
	let capped = false;
	for (let page = 0; ; page += 1) {
		if (page === MAX_PAGES) {
			capped = true;
			break;
		}
		const result = await deps.accounts.listPage(pageToken, PAGE_SIZE);
		for (const u of result.users) {
			if (u.customClaims?.["premium"] !== true || !u.email) continue;
			const account: PremiumAccount = { uid: u.uid, email: u.email };
			if (u.displayName) account.displayName = u.displayName;
			if (u.lastSignInTime) account.lastSignInTime = u.lastSignInTime;
			found.push(account);
		}
		pageToken = result.nextPageToken;
		if (!pageToken) break;
	}
	if (capped) {
		logger.warn("admin premium list hit the page cap", { maxPages: MAX_PAGES });
	}
	logger.info("admin premium list", { count: found.length });
	return found.sort((a, b) => a.email.localeCompare(b.email));
}
