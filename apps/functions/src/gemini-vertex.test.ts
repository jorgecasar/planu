import { expect, it } from "vitest";
import {
	CLOUD_AI_LOCATION,
	generationConfig,
	MAX_CALL_MS,
	MAX_OUTPUT_TOKENS,
	throwIfBlocked,
	vertexClientOptions,
} from "./gemini-vertex.js";
import { ModelBlockedError } from "./generate-with-cloud-ai.js";

it("calls Vertex AI through the EU multi-region endpoint, with no API key", () => {
	const options = vertexClientOptions("planu-app");

	expect(options.vertexai).toBe(true);
	expect(options.project).toBe("planu-app");
	expect(options.location).toBe(CLOUD_AI_LOCATION);
	expect(options.location).toBe("eu");
	// Regional endpoints answer 404 for the current Gemini models; the `eu`
	// multi-region endpoint keeps processing in the EU (checked 2026-12-13).
	expect(options.httpOptions.baseUrl).toBe(
		"https://aiplatform.eu.rep.googleapis.com/",
	);
	expect(JSON.stringify(options)).not.toMatch(/apiKey/i);
});

it("caps the output of every call, with or without a response schema", () => {
	expect(MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(4096);
	expect(generationConfig().maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
	const withSchema = generationConfig({ type: "object" });
	expect(withSchema.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
	expect(withSchema).toMatchObject({ responseMimeType: "application/json" });
});

it("aborts a call that takes longer than the time limit", () => {
	expect(MAX_CALL_MS).toBeLessThanOrEqual(30_000);
	const { abortSignal } = generationConfig();
	expect(abortSignal).toBeInstanceOf(AbortSignal);
	expect(abortSignal.aborted).toBe(false);
});

it("treats a blocked prompt or a safety finish as a block, and a normal answer as fine", () => {
	expect(() =>
		throwIfBlocked({ promptFeedback: { blockReason: "SAFETY" } }),
	).toThrow(ModelBlockedError);
	expect(() =>
		throwIfBlocked({ candidates: [{ finishReason: "PROHIBITED_CONTENT" }] }),
	).toThrow(ModelBlockedError);
	expect(() =>
		throwIfBlocked({ candidates: [{ finishReason: "STOP" }] }),
	).not.toThrow();
	expect(() =>
		throwIfBlocked({ candidates: [{ finishReason: "MAX_TOKENS" }] }),
	).not.toThrow();
});

it.each([
	"RECITATION",
	"LANGUAGE",
	"IMAGE_PROHIBITED_CONTENT",
	"IMAGE_RECITATION",
])("treats the %s finish as a block", (finishReason) => {
	expect(() => throwIfBlocked({ candidates: [{ finishReason }] })).toThrow(
		ModelBlockedError,
	);
});
