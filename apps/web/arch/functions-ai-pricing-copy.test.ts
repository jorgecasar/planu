import { describe, expect, test } from "vitest";
import {
	AI_PRICES as source,
	estimateCost as sourceCost,
} from "../src/domain/ai-pricing.js";

/**
 * `apps/functions/src/ai-pricing.ts` is a copy of the price table (functions
 * cannot import the web app). This fails when the figures or the `verified`
 * flags drift apart (ADR 0025).
 */
const copy = await import(
	new URL("../../functions/src/ai-pricing.ts", import.meta.url).href
);

const strip = (table: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(table).map(([model, price]) => {
			const p = price as {
				inputPerMillion: number;
				outputPerMillion: number;
				verified: boolean;
			};
			return [model, [p.inputPerMillion, p.outputPerMillion, p.verified]];
		}),
	);

describe("functions copy of the AI price table", () => {
	test("has the same models, figures and verified flags", () => {
		expect(strip(copy.AI_PRICES)).toEqual(strip(source));
	});

	test("estimates like the source", () => {
		const input = {
			model: "gemini-2.5-flash-lite",
			promptTokens: 1234,
			candidatesTokens: 567,
		};
		expect(copy.estimateCost(input)).toBe(sourceCost(input));
		expect(copy.estimateCost({ ...input, model: "nope" })).toBeUndefined();
	});
});
