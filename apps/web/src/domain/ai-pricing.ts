/**
 * Price list for cloud AI and the cost estimate derived from it (ADR 0024).
 *
 * The ONE table of prices in the repository. Pure and import-free on purpose:
 * `scripts/ai-usage-report.js` loads this very file from Node, so it must not
 * pull in anything else. Figures are USD per 1M tokens, the currency of the
 * price list: there is no conversion to euros anywhere.
 *
 * Every number shown to people is an ESTIMATE: usage is stored as tokens
 * (ADR 0021) and priced here, so correcting a price never rewrites history.
 */

export interface ModelPrice {
	currency: "USD";
	/** USD per 1M input tokens (text, image and video are priced the same). */
	inputPerMillion: number;
	/** USD per 1M output tokens; the output includes thinking tokens. */
	outputPerMillion: number;
	/** Where the figures come from. */
	source: string;
	/** True only when the price of THE SERVICE WE CALL was checked. */
	verified: boolean;
}

export const AI_PRICES: Readonly<Record<string, ModelPrice>> = {
	"gemini-3.1-flash-lite": {
		currency: "USD",
		inputPerMillion: 0.25,
		outputPerMillion: 1.5,
		source:
			"Google's launch announcement of Gemini 3.1 Flash-Lite and third-party catalogues, 2026-12-13: the official Vertex AI pricing table was not read, unverified",
		verified: false,
	},
	"gemini-2.5-flash-lite": {
		currency: "USD",
		inputPerMillion: 0.1,
		outputPerMillion: 0.4,
		source:
			"Gemini Developer API paid tier, standard, verified on Google's pricing page on 2026-12-13. The function calls Vertex AI (europe-west1): assumed equal to the Developer API, unverified",
		verified: false,
	},
};

/** Said wherever a figure in money is shown. */
export const CLOUD_AI_PRICE_NOTE =
	"Estimate from the Gemini Developer API list price; the Vertex AI price is unverified";

export function priceOf(model: string): ModelPrice | undefined {
	return Object.hasOwn(AI_PRICES, model) ? AI_PRICES[model] : undefined;
}

export interface CostInput {
	model: string;
	promptTokens: number;
	candidatesTokens: number;
}

const isCount = (value: number): boolean =>
	Number.isFinite(value) && value >= 0;

/**
 * Estimated cost in USD, or `undefined` when the model has no price in the
 * table or the counts are not valid: an unknown cost is never shown as zero.
 */
export function estimateCost(input: CostInput): number | undefined {
	const price = priceOf(input.model);
	if (
		!price ||
		!isCount(input.promptTokens) ||
		!isCount(input.candidatesTokens)
	)
		return undefined;
	return (
		(input.promptTokens * price.inputPerMillion +
			input.candidatesTokens * price.outputPerMillion) /
		1_000_000
	);
}
