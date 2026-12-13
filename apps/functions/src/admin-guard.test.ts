import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";
import { requireAdmin, shortHash } from "./admin-guard.js";

async function code(promise: Promise<unknown>): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof HttpsError ? error.code : "other";
	}
	return undefined;
}

const live = (claims: Record<string, unknown> | undefined) =>
	vi.fn(async () => claims);

describe("requireAdmin", () => {
	it("rejects a call without a session as unauthenticated", async () => {
		expect(await code(requireAdmin(undefined, live({ admin: true })))).toBe(
			"unauthenticated",
		);
	});

	it("rejects a token without the admin claim", async () => {
		const auth = { uid: "u", token: { premium: true } };
		expect(await code(requireAdmin(auth, live({ admin: true })))).toBe(
			"permission-denied",
		);
	});

	it("only accepts the boolean true", async () => {
		for (const admin of ["true", 1, "yes", {}]) {
			const auth = { uid: "u", token: { admin } };
			expect(await code(requireAdmin(auth, live({ admin: true })))).toBe(
				"permission-denied",
			);
		}
	});

	it("rejects an admin whose claim was revoked after the token was issued", async () => {
		const auth = { uid: "u", token: { admin: true } };
		expect(await code(requireAdmin(auth, live({ premium: true })))).toBe(
			"permission-denied",
		);
		expect(await code(requireAdmin(auth, live(undefined)))).toBe(
			"permission-denied",
		);
	});

	it("returns the uid of a current admin", async () => {
		const lookup = live({ admin: true });
		const auth = { uid: "u1", token: { admin: true } };
		expect(await requireAdmin(auth, lookup)).toBe("u1");
		expect(lookup).toHaveBeenCalledWith("u1");
	});
});

describe("shortHash", () => {
	it("is stable, short and hides the input", () => {
		expect(shortHash("a@example.com")).toBe(shortHash("a@example.com"));
		expect(shortHash("a@example.com")).toMatch(/^[0-9a-f]{12}$/);
		expect(shortHash("a@example.com")).not.toBe(shortHash("b@example.com"));
	});
});
