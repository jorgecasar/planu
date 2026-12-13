import { expect, test } from "vitest";
import { DEFAULT_AI_MODEL, toAiUsage } from "./ai-usage.js";

const usageMetadata = {
	promptTokenCount: 10,
	candidatesTokenCount: 5,
	totalTokenCount: 15,
};

test("records a cloud generation with its tokens and duration", () => {
	expect(
		toAiUsage({
			response: { inferenceSource: "in_cloud", usageMetadata },
			durationMs: 120,
		}),
	).toEqual({
		model: DEFAULT_AI_MODEL,
		promptTokenCount: 10,
		candidatesTokenCount: 5,
		totalTokenCount: 15,
		durationMs: 120,
	});
});

test("uses the model the response names", () => {
	const usage = toAiUsage({
		response: {
			inferenceSource: "in_cloud",
			usageMetadata,
			modelVersion: "gemini-x",
		},
		durationMs: 1,
	});
	expect(usage?.model).toBe("gemini-x");
});

test("never records an on-device generation", () => {
	expect(
		toAiUsage({
			response: { inferenceSource: "on_device", usageMetadata },
			durationMs: 1,
		}),
	).toBeUndefined();
});

test("records nothing without usageMetadata", () => {
	expect(
		toAiUsage({
			response: { inferenceSource: "in_cloud" },
			durationMs: 1,
		}),
	).toBeUndefined();
});

test("missing token counts become 0 and durations are whole, non-negative", () => {
	const usage = toAiUsage({
		response: { inferenceSource: "in_cloud", usageMetadata: {} },
		durationMs: 12.7,
	});
	expect(usage).toMatchObject({
		promptTokenCount: 0,
		candidatesTokenCount: 0,
		totalTokenCount: 0,
		durationMs: 13,
	});
});
