import { expect, it, vi } from "vitest";

const onCall = vi.fn((options: unknown, handler: unknown) => ({
	__options: options,
	__handler: handler,
}));

vi.mock("firebase-functions/v2/https", async (original) => ({
	...(await original<object>()),
	onCall,
}));

it("exports reportProblem with App Check enforced, EU region and GITHUB_REPORTS_TOKEN secret", async () => {
	const mod = (await import("./index.js")) as Record<string, unknown>;

	expect(mod).toHaveProperty("reportProblem");
	const callable = mod["reportProblem"] as
		| { __options?: Record<string, unknown>; __handler?: unknown }
		| undefined;
	expect(typeof callable?.__handler).toBe("function");
	expect(callable?.__options).toEqual(
		expect.objectContaining({
			region: "europe-west1",
			enforceAppCheck: true,
			secrets: [expect.objectContaining({ name: "GITHUB_REPORTS_TOKEN" })],
		}),
	);
}, 60_000);
