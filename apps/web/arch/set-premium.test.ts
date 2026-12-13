import { describe, expect, test, vi } from "vitest";

/**
 * `scripts/set-premium.js` grants or revokes the `premium` claim. It talks to
 * the Identity Toolkit REST API (a user token from `gcloud` needs the quota
 * project header, which the Admin SDK does not send). Tested with a fake
 * `fetch`: no network.
 */
const { setPremium, mergePremium } = await import(
	new URL("../../../scripts/set-premium.js", import.meta.url).href
);

describe("mergePremium", () => {
	test("grants premium and keeps the other claims", () => {
		expect(JSON.parse(mergePremium('{"admin":true}', true))).toEqual({
			admin: true,
			premium: true,
		});
	});

	test("revokes only premium", () => {
		expect(
			JSON.parse(mergePremium('{"admin":true,"premium":true}', false)),
		).toEqual({ admin: true });
	});

	test("starts from nothing when the account has no claims", () => {
		expect(JSON.parse(mergePremium(undefined, true))).toEqual({
			premium: true,
		});
	});
});

describe("setPremium", () => {
	const reply = (body: unknown) =>
		new Response(JSON.stringify(body), { status: 200 });

	test("looks the account up by email and updates its claims with the quota project header", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(
				reply({ users: [{ localId: "uid-1", customAttributes: "{}" }] }),
			)
			.mockResolvedValueOnce(reply({ localId: "uid-1" }));

		const uid = await setPremium({
			email: "a@example.com",
			revoke: false,
			token: "t0ken",
			fetchImpl,
		});

		expect(uid).toBe("uid-1");
		const callAt = (index: number) => {
			const call = fetchImpl.mock.calls[index];
			if (!call) throw new Error(`fetch call ${index} is missing`);
			return call;
		};
		const lookup = callAt(0);
		const update = callAt(1);
		expect(lookup[0]).toContain("/projects/planu-app/accounts:lookup");
		expect(JSON.parse(lookup[1].body)).toEqual({ email: ["a@example.com"] });
		expect(lookup[1].headers["x-goog-user-project"]).toBe("planu-app");
		expect(lookup[1].headers.Authorization).toBe("Bearer t0ken");
		expect(update[0]).toContain("/projects/planu-app/accounts:update");
		expect(JSON.parse(update[1].body)).toEqual({
			localId: "uid-1",
			customAttributes: '{"premium":true}',
		});
	});

	test("fails clearly when the account does not exist yet", async () => {
		const fetchImpl = vi.fn().mockResolvedValueOnce(reply({}));

		await expect(
			setPremium({
				email: "nobody@example.com",
				revoke: false,
				token: "t",
				fetchImpl,
			}),
		).rejects.toThrow(/signed in|exist/i);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	test("does not report success when the update is refused", async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(
				reply({ users: [{ localId: "uid-1", customAttributes: "{}" }] }),
			)
			.mockResolvedValueOnce(
				new Response('{"error":{"message":"PERMISSION_DENIED"}}', {
					status: 403,
				}),
			);

		await expect(
			setPremium({
				email: "a@example.com",
				revoke: false,
				token: "t",
				fetchImpl,
			}),
		).rejects.toThrow(/403|PERMISSION_DENIED/);
	});
});
