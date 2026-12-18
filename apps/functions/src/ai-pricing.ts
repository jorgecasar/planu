/**
 * COPY of the price table in `apps/web/src/domain/ai-pricing.ts` (ADR 0024):
 * `apps/functions` cannot import `apps/web`. Keep the figures and the
 * `verified` flags identical; `ai-pricing.test.ts` here compares them with the
 * source so a drift fails the build.
 */
export interface ModelPrice {
	inputPerMillion: number;
	outputPerMillion: number;
	/** True only when the price of THE SERVICE WE CALL was checked. */
	verified: boolean;
}

export const AI_PRICES: Readonly<Record<string, ModelPrice>> = {
	"gemini-3.1-flash-lite": {
		inputPerMillion: 0.275,
		outputPerMillion: 1.65,
		verified: true,
	},
	"gemini-2.5-flash-lite": {
		inputPerMillion: 0.1,
		outputPerMillion: 0.4,
		verified: false,
	},
};

export function priceOf(model: string): ModelPrice | undefined {
	return Object.hasOwn(AI_PRICES, model) ? AI_PRICES[model] : undefined;
}

/** Estimated cost in USD, or undefined when unknown (never shown as zero). */
export function estimateCost(input: {
	model: string;
	promptTokens: number;
	candidatesTokens: number;
}): number | undefined {
	const price = priceOf(input.model);
	const ok = (n: number) => Number.isFinite(n) && n >= 0;
	if (!price || !ok(input.promptTokens) || !ok(input.candidatesTokens)) {
		return undefined;
	}
	return (
		(input.promptTokens * price.inputPerMillion +
			input.candidatesTokens * price.outputPerMillion) /
		1_000_000
	);
}
