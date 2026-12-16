import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";
import {
	type AccountPage,
	type AdminListPremiumDeps,
	handleAdminListPremium,
	MAX_PAGES,
	PAGE_SIZE,
} from "./admin-list-premium.js";

const admin = { uid: "admin-1", token: { admin: true } };

const user = (
	email: string | undefined,
	claims: Record<string, unknown> | undefined,
	extra: Record<string, unknown> = {},
) => ({
	uid: `uid-${email ?? "none"}`,
	email,
	customClaims: claims,
	...extra,
});

function deps(
	pages: AccountPage[],
	over: Partial<AdminListPremiumDeps> = {},
): AdminListPremiumDeps {
	let i = 0;
	return {
		accounts: { listPage: vi.fn(async () => pages[i++] ?? { users: [] }) },
		getClaims: vi.fn(async () => ({ admin: true })),
		...over,
	};
}

async function code(promise: Promise<unknown>): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof HttpsError ? error.code : "other";
	}
	return undefined;
}

describe("handleAdminListPremium", () => {
	it("rejects callers that are not signed in or not admin", async () => {
		expect(await code(handleAdminListPremium({ data: null }, deps([])))).toBe(
			"unauthenticated",
		);
		expect(
			await code(
				handleAdminListPremium(
					{ auth: { uid: "u", token: {} }, data: null },
					deps([]),
				),
			),
		).toBe("permission-denied");
	});

	it("rejects an admin whose claim was revoked after the token was issued", async () => {
		const d = deps([], { getClaims: vi.fn(async () => ({})) });
		expect(
			await code(handleAdminListPremium({ auth: admin, data: null }, d)),
		).toBe("permission-denied");
		expect(d.accounts.listPage).not.toHaveBeenCalled();
	});

	it("returns only accounts with premium === true, sorted by email", async () => {
		const d = deps([
			{
				users: [
					user("zed@x.es", { premium: true }),
					user("no@x.es", {}),
					user("str@x.es", { premium: "true" }),
					user("none@x.es", undefined),
					user(
						"ana@x.es",
						{ premium: true, admin: true },
						{
							displayName: "Ana",
							lastSignInTime: "Mon, 14 Dec 2026 10:00:00 GMT",
						},
					),
				],
			},
		]);
		const result = await handleAdminListPremium({ auth: admin, data: null }, d);
		expect(result).toEqual([
			{
				uid: "uid-ana@x.es",
				email: "ana@x.es",
				displayName: "Ana",
				lastSignInTime: "Mon, 14 Dec 2026 10:00:00 GMT",
			},
			{ uid: "uid-zed@x.es", email: "zed@x.es" },
		]);
	});

	it("skips premium accounts with no email (they cannot be revoked by email)", async () => {
		const d = deps([{ users: [user(undefined, { premium: true })] }]);
		expect(
			await handleAdminListPremium({ auth: admin, data: null }, d),
		).toEqual([]);
	});

	it("follows the page token across pages", async () => {
		const d = deps([
			{ users: [user("b@x.es", { premium: true })], nextPageToken: "t1" },
			{ users: [user("a@x.es", { premium: true })] },
		]);
		const result = await handleAdminListPremium({ auth: admin, data: null }, d);
		expect(result.map((r) => r.email)).toEqual(["a@x.es", "b@x.es"]);
		expect(d.accounts.listPage).toHaveBeenNthCalledWith(
			1,
			undefined,
			PAGE_SIZE,
		);
		expect(d.accounts.listPage).toHaveBeenNthCalledWith(2, "t1", PAGE_SIZE);
	});

	it("stops at the hard cap of pages", async () => {
		const page: AccountPage = {
			users: [user("a@x.es", { premium: true })],
			nextPageToken: "more",
		};
		const d = deps(Array.from({ length: MAX_PAGES + 5 }, () => page));
		await handleAdminListPremium({ auth: admin, data: null }, d);
		expect(d.accounts.listPage).toHaveBeenCalledTimes(MAX_PAGES);
	});

	it("logs only the count, never emails or uids", async () => {
		const { logger } = await import("firebase-functions");
		const spies = (["info", "warn", "error", "log"] as const).map((level) =>
			vi.spyOn(logger, level).mockImplementation(() => undefined),
		);
		const d = deps([{ users: [user("secret@x.es", { premium: true })] }]);
		await handleAdminListPremium({ auth: admin, data: null }, d);
		const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
		expect(logged).not.toContain("secret@x.es");
		expect(logged).not.toContain("uid-secret");
		expect(logged).toContain('"count":1');
		for (const s of spies) s.mockRestore();
	});
});
