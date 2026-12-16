import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";
import {
	type AdminSetPremiumDeps,
	handleAdminSetPremium,
	mergePremiumClaims,
} from "./admin-set-premium.js";

const NOW = new Date("2026-12-13T10:00:00Z");
const admin = { uid: "admin-1", token: { admin: true } };

function deps(over: Partial<AdminSetPremiumDeps> = {}): AdminSetPremiumDeps {
	return {
		accounts: {
			getUserByEmail: vi.fn(async () => ({
				uid: "target-1",
				customClaims: { premium: false, theme: "dark" } as
					| Record<string, unknown>
					| undefined,
			})),
			getClaims: vi.fn(
				async () => ({ admin: true }) as Record<string, unknown>,
			),
			setClaims: vi.fn(async () => {}),
		},
		audit: { append: vi.fn(async () => {}) },
		now: () => NOW,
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

const req = (
	data: unknown,
	...auth: [] | [{ uid: string; token: Record<string, unknown> } | undefined]
) => ({ auth: auth.length === 0 ? admin : auth[0], data });

describe("mergePremiumClaims", () => {
	it("grants premium and keeps the other claims", () => {
		expect(mergePremiumClaims({ admin: true }, true)).toEqual({
			admin: true,
			premium: true,
		});
	});
	it("revokes only premium", () => {
		expect(mergePremiumClaims({ admin: true, premium: true }, false)).toEqual({
			admin: true,
		});
	});
	it("starts from nothing", () => {
		expect(mergePremiumClaims(undefined, true)).toEqual({ premium: true });
	});
});

describe("handleAdminSetPremium: who may call", () => {
	it("rejects no session and non-admins before touching anything", async () => {
		const d = deps();
		const data = { email: "a@example.com", premium: true };
		expect(await code(handleAdminSetPremium(req(data, undefined), d))).toBe(
			"unauthenticated",
		);
		expect(
			await code(
				handleAdminSetPremium(
					req(data, { uid: "u", token: { premium: true } }),
					d,
				),
			),
		).toBe("permission-denied");
		expect(d.accounts.getUserByEmail).not.toHaveBeenCalled();
		expect(d.audit.append).not.toHaveBeenCalled();
	});
});

describe("handleAdminSetPremium: input", () => {
	it.each([
		undefined,
		null,
		"x",
		{},
		{ email: "a@example.com" },
		{ email: "a@example.com", premium: "true" },
		{ email: 5, premium: true },
		{ email: "not-an-email", premium: true },
		{ email: "a b@example.com", premium: true },
		{ email: `${"a".repeat(250)}@example.com`, premium: true },
		{ email: "a@example.com", premium: true, extra: 1 },
	])("rejects %j", async (data) => {
		const d = deps();
		expect(await code(handleAdminSetPremium(req(data), d))).toBe(
			"invalid-argument",
		);
		expect(d.accounts.setClaims).not.toHaveBeenCalled();
	});
});

describe("handleAdminSetPremium: effect", () => {
	it("grants premium keeping other claims, and returns uid and premium", async () => {
		const d = deps();
		const result = await handleAdminSetPremium(
			req({ email: "  Target@Example.com ", premium: true }),
			d,
		);
		expect(result).toEqual({ uid: "target-1", premium: true });
		expect(d.accounts.getUserByEmail).toHaveBeenCalledWith(
			"target@example.com",
		);
		expect(d.accounts.setClaims).toHaveBeenCalledWith("target-1", {
			premium: true,
			theme: "dark",
		});
	});

	it("revokes premium", async () => {
		const d = deps();
		const result = await handleAdminSetPremium(
			req({ email: "t@example.com", premium: false }),
			d,
		);
		expect(result).toEqual({ uid: "target-1", premium: false });
		expect(d.accounts.setClaims).toHaveBeenCalledWith("target-1", {
			theme: "dark",
		});
	});

	it("never removes the admin claim of the caller, even on themselves", async () => {
		const d = deps({
			accounts: {
				getUserByEmail: vi.fn(async () => ({
					uid: "admin-1",
					customClaims: { admin: true, premium: true },
				})),
				getClaims: vi.fn(async () => ({ admin: true })),
				setClaims: vi.fn(async () => {}),
			},
		});
		await handleAdminSetPremium(
			req({ email: "me@example.com", premium: false }),
			d,
		);
		expect(d.accounts.setClaims).toHaveBeenCalledWith("admin-1", {
			admin: true,
		});
	});

	it("refuses if the resulting claims would lose admin from an admin target", async () => {
		const d = deps({
			accounts: {
				getUserByEmail: vi.fn(async () => ({
					uid: "admin-1",
					customClaims: { admin: true },
				})),
				getClaims: vi.fn(async () => ({ admin: true })),
				setClaims: vi.fn(async () => {}),
			},
		});
		await handleAdminSetPremium(
			req({ email: "me@example.com", premium: true }),
			d,
		);
		const call = vi.mocked(d.accounts.setClaims).mock.calls[0];
		expect(call?.[1]["admin"]).toBe(true);
	});

	it("answers not-found for an unknown email", async () => {
		const d = deps({
			accounts: {
				getUserByEmail: vi.fn(async () => undefined),
				getClaims: vi.fn(async () => ({ admin: true })),
				setClaims: vi.fn(async () => {}),
			},
		});
		expect(
			await code(
				handleAdminSetPremium(
					req({ email: "x@example.com", premium: true }),
					d,
				),
			),
		).toBe("not-found");
		expect(d.audit.append).not.toHaveBeenCalled();
	});
});

describe("handleAdminSetPremium: audit", () => {
	it("appends who, what, target uid, when, and no email or hash of it", async () => {
		const d = deps();
		await handleAdminSetPremium(
			req({ email: "Target@example.com", premium: true }),
			d,
		);
		expect(d.audit.append).toHaveBeenCalledWith({
			actorUid: "admin-1",
			action: "grant_premium",
			targetUid: "target-1",
			outcome: "attempted",
			at: NOW,
		});
		expect(JSON.stringify(vi.mocked(d.audit.append).mock.calls)).not.toContain(
			"example.com",
		);
		expect(vi.mocked(d.audit.append).mock.calls[0]?.[0]).not.toHaveProperty(
			"targetEmailHash",
		);
	});

	it("records a revoke as revoke_premium", async () => {
		const d = deps();
		await handleAdminSetPremium(
			req({ email: "t@example.com", premium: false }),
			d,
		);
		expect(vi.mocked(d.audit.append).mock.calls[0]?.[0].action).toBe(
			"revoke_premium",
		);
	});

	it("fails closed: no audit record, no change", async () => {
		const d = deps({
			audit: {
				append: vi.fn(async () => {
					throw new Error("down");
				}),
			},
		});
		expect(
			await code(
				handleAdminSetPremium(
					req({ email: "t@example.com", premium: true }),
					d,
				),
			),
		).toBe("internal");
		expect(d.accounts.setClaims).not.toHaveBeenCalled();
	});

	it("logs the underlying audit error (message only, no email) before failing", async () => {
		const spy = vi.spyOn(logger, "error").mockImplementation(() => {});
		const d = deps({
			audit: {
				append: vi.fn(async () => {
					throw new Error("firestore unavailable");
				}),
			},
		});
		await code(
			handleAdminSetPremium(req({ email: "t@example.com", premium: true }), d),
		);
		expect(spy).toHaveBeenCalledTimes(1);
		const error = spy.mock.calls[0]?.[1] as Error;
		expect(error).toBeInstanceOf(Error);
		const logged = `${error.message}\n${error.stack}`;
		expect(logged).toContain("firestore unavailable");
		expect(logged).not.toContain("example.com");
		spy.mockRestore();
	});

	it("marks the audit as failed when setClaims throws, and rethrows", async () => {
		const d = deps();
		d.accounts.setClaims = vi.fn(async () => {
			throw new Error("auth down");
		});
		expect(
			await code(
				handleAdminSetPremium(
					req({ email: "t@example.com", premium: true }),
					d,
				),
			),
		).toBe("other");
		const calls = vi.mocked(d.audit.append).mock.calls.map((c) => c[0]);
		expect(calls.map((c) => c.outcome)).toEqual(["attempted", "failed"]);
		expect(calls[1]).toEqual({
			actorUid: "admin-1",
			action: "grant_premium",
			targetUid: "target-1",
			outcome: "failed",
			at: NOW,
		});
		expect(JSON.stringify(calls)).not.toContain("example.com");
	});

	it("still rethrows the setClaims error if the failure marker cannot be written", async () => {
		const spy = vi.spyOn(logger, "error").mockImplementation(() => {});
		const append = vi
			.fn<AdminSetPremiumDeps["audit"]["append"]>()
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("audit down"));
		const d = deps({ audit: { append } });
		d.accounts.setClaims = vi.fn(async () => {
			throw new Error("auth down");
		});
		await expect(
			handleAdminSetPremium(req({ email: "t@example.com", premium: true }), d),
		).rejects.toThrow("auth down");
		spy.mockRestore();
	});

	it("writes a single attempted entry on success", async () => {
		const d = deps();
		await handleAdminSetPremium(
			req({ email: "t@example.com", premium: true }),
			d,
		);
		expect(d.audit.append).toHaveBeenCalledTimes(1);
	});
});
