import { expect, test } from "vitest";
import { hasAdminClaim } from "./is-admin.js";
import type { SessionUser } from "./ports/session.js";

const userWith = (
	getIdTokenResult?: SessionUser["getIdTokenResult"],
): SessionUser => ({ uid: "u1", getIdTokenResult }) as unknown as SessionUser;

test("true only when the token has admin === true", async () => {
	const claims = (c: Record<string, unknown>) =>
		hasAdminClaim(userWith(async () => ({ claims: c })));
	await expect(claims({ admin: true })).resolves.toBe(true);
	await expect(claims({ admin: "true" })).resolves.toBe(false);
	await expect(claims({ premium: true })).resolves.toBe(false);
});

test("false without session, without token support or when reading fails", async () => {
	await expect(hasAdminClaim(null)).resolves.toBe(false);
	await expect(hasAdminClaim(undefined)).resolves.toBe(false);
	await expect(hasAdminClaim(userWith())).resolves.toBe(false);
	await expect(
		hasAdminClaim(
			userWith(async () => {
				throw new Error("offline");
			}),
		),
	).resolves.toBe(false);
});
