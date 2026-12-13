import { expect, it, vi } from "vitest";

const onCall = vi.fn((_options: unknown, handler: unknown) => handler);
vi.mock("firebase-functions/v2/https", async (original) => ({
	...(await original<object>()),
	onCall,
}));

it("declares the callable with App Check enforced, in the EU region", async () => {
	await import("./index.js");

	expect(onCall).toHaveBeenCalledWith(
		expect.objectContaining({
			region: "europe-west1",
			enforceAppCheck: true,
		}),
		expect.any(Function),
	);
});
