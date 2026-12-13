/**
 * What one cloud generation cost, in tokens (ADR 0021, HU-555). Tokens only,
 * never euros: pricing is applied later from a table, so a price change does
 * not rewrite history.
 */
export interface AiUsage {
	userId: string;
	model: string;
	promptTokenCount: number;
	candidatesTokenCount: number;
	totalTokenCount: number;
	durationMs: number;
}

/** The model the app asks Firebase AI Logic for when the response names none. */
export const DEFAULT_AI_MODEL = "gemini-2.5-flash-lite";

/** The part of a model response this needs; the SDK's own type is wider. */
export interface UsageResponse {
	inferenceSource?: string | undefined;
	modelVersion?: string | undefined;
	usageMetadata?:
		| {
				promptTokenCount?: number | undefined;
				candidatesTokenCount?: number | undefined;
				totalTokenCount?: number | undefined;
		  }
		| undefined;
}

const count = (value: number | undefined): number =>
	Number.isFinite(value) ? Math.max(0, Math.round(value as number)) : 0;

/**
 * The usage to record, or `undefined` when there is nothing to record: the
 * generation ran on the device (free for us) or the SDK reported no usage.
 */
export function toAiUsage(input: {
	response: UsageResponse;
	durationMs: number;
}): Omit<AiUsage, "userId"> | undefined {
	const { response } = input;
	if (response.inferenceSource !== "in_cloud") return undefined;
	const metadata = response.usageMetadata;
	if (!metadata) return undefined;
	return {
		model: response.modelVersion || DEFAULT_AI_MODEL,
		promptTokenCount: count(metadata.promptTokenCount),
		candidatesTokenCount: count(metadata.candidatesTokenCount),
		totalTokenCount: count(metadata.totalTokenCount),
		durationMs: count(input.durationMs),
	};
}
