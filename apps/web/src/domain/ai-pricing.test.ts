import { expect, test } from "vitest";
import {
	AI_PRICES,
	CLOUD_AI_PRICE_NOTE,
	estimateCost,
	priceOf,
} from "./ai-pricing.js";

test("gemini-2.5-flash-lite: 1M input tokens cost 0.10 and 1M output tokens 0.40 USD", () => {
	const model = "gemini-2.5-flash-lite";
	expect(
		estimateCost({ model, promptTokens: 1_000_000, candidatesTokens: 0 }),
	).toBeCloseTo(0.1, 10);
	expect(
		estimateCost({ model, promptTokens: 0, candidatesTokens: 1_000_000 }),
	).toBeCloseTo(0.4, 10);
	expect(
		estimateCost({ model, promptTokens: 1_000, candidatesTokens: 500 }),
	).toBeCloseTo(0.0003, 10);
});

test("zero tokens cost zero", () => {
	expect(
		estimateCost({
			model: "gemini-2.5-flash-lite",
			promptTokens: 0,
			candidatesTokens: 0,
		}),
	).toBe(0);
});

test("a model that is not in the table has no estimate: no price is invented", () => {
	expect(
		estimateCost({ model: "unknown", promptTokens: 10, candidatesTokens: 10 }),
	).toBeUndefined();
});

test("invalid token counts have no estimate", () => {
	const model = "gemini-2.5-flash-lite";
	expect(
		estimateCost({ model, promptTokens: -1, candidatesTokens: 0 }),
	).toBeUndefined();
	expect(
		estimateCost({ model, promptTokens: Number.NaN, candidatesTokens: 0 }),
	).toBeUndefined();
});

test("every entry says where it comes from and whether it was verified", () => {
	for (const price of Object.values(AI_PRICES)) {
		expect(price.source.length).toBeGreaterThan(10);
		expect(typeof price.verified).toBe("boolean");
		expect(price.currency).toBe("USD");
	}
});

test("the Vertex price of the model in use is marked as unverified", () => {
	const price = priceOf("gemini-2.5-flash-lite");
	expect(price?.verified).toBe(false);
	expect(price?.source).toMatch(/Vertex/);
	expect(price?.source).toMatch(/unverified/);
	expect(CLOUD_AI_PRICE_NOTE).toMatch(/estimate/i);
});

test("gemini-3.1-flash-lite is priced at 0.275 input and 1.65 output USD per 1M, verified on the Vertex AI catalogue", () => {
	const price = priceOf("gemini-3.1-flash-lite");

	expect(price?.inputPerMillion).toBe(0.275);
	expect(price?.outputPerMillion).toBe(1.65);
	expect(price?.verified).toBe(true);
	expect(price?.source).toMatch(/Cloud Billing/);
	expect(
		estimateCost({
			model: "gemini-3.1-flash-lite",
			promptTokens: 1_000_000,
			candidatesTokens: 1_000_000,
		}),
	).toBeCloseTo(1.925, 10);
});
