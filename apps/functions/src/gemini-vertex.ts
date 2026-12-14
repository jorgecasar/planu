import { GoogleGenAI } from "@google/genai";
import {
	type CloudPart,
	type GeminiClient,
	ModelBlockedError,
} from "./generate-with-cloud-ai.js";

/**
 * Vertex AI "eu" multi-region: the data is processed inside the EU. The
 * regional endpoints (europe-west1 and the rest) answer 404 for the current
 * Gemini models (checked 2026-12-13), so the function itself stays in
 * europe-west1 but the model is called here.
 */
export const CLOUD_AI_LOCATION = "eu";
const CLOUD_AI_BASE_URL = "https://aiplatform.eu.rep.googleapis.com/";

/**
 * Hard ceiling on what one call may write. An event with its tags is ~150
 * tokens; two runaway generations on 2026-12-14 wrote 65,520 tokens each
 * (about 0.1 USD apiece, two minutes long) because nothing capped them.
 */
export const MAX_OUTPUT_TOKENS = 2048;

/**
 * Time limit for one call. Normal answers take about a second; the runaway
 * ones took two minutes. A call that exceeds this is aborted, so a stuck
 * generation stops costing money and the user gets a prompt error.
 */
export const MAX_CALL_MS = 20_000;

/** What every call asks of the model: the cap, and JSON when a schema is given. */
export function generationConfig(responseSchema?: unknown) {
	return {
		maxOutputTokens: MAX_OUTPUT_TOKENS,
		abortSignal: AbortSignal.timeout(MAX_CALL_MS),
		...(responseSchema
			? {
					responseMimeType: "application/json",
					responseJsonSchema: responseSchema,
				}
			: {}),
	};
}

/** Vertex mode with Application Default Credentials: no API key anywhere. */
export function vertexClientOptions(project: string) {
	return {
		vertexai: true,
		project,
		location: CLOUD_AI_LOCATION,
		httpOptions: { baseUrl: CLOUD_AI_BASE_URL },
	} as const;
}

const BLOCKED_FINISH: ReadonlySet<string> = new Set([
	"SAFETY",
	"PROHIBITED_CONTENT",
	"BLOCKLIST",
	"SPII",
	"IMAGE_SAFETY",
	"IMAGE_PROHIBITED_CONTENT",
	"RECITATION",
	"IMAGE_RECITATION",
	"LANGUAGE",
]);

/**
 * A blocked prompt or answer carries no text: say so instead of returning an
 * empty "success". Only the reason is kept, never any content.
 */
export function throwIfBlocked(response: {
	promptFeedback?: { blockReason?: unknown } | undefined;
	candidates?: { finishReason?: unknown }[] | undefined;
}): void {
	const blockReason = response.promptFeedback?.blockReason;
	if (blockReason) throw new ModelBlockedError(String(blockReason));
	const finish = response.candidates?.[0]?.finishReason;
	if (finish && BLOCKED_FINISH.has(String(finish))) {
		throw new ModelBlockedError(String(finish));
	}
}

/** The one place that knows the SDK. */
export function createVertexGemini(options: { project: string }): GeminiClient {
	const ai = new GoogleGenAI(vertexClientOptions(options.project));
	return {
		async generate({ model, parts, responseSchema }) {
			const response = await ai.models.generateContent({
				model,
				contents: [{ role: "user", parts: parts as CloudPart[] }],
				config: generationConfig(responseSchema),
			});
			throwIfBlocked(response);
			const usage = response.usageMetadata;
			if (response.candidates?.[0]?.finishReason === "MAX_TOKENS") {
				// Visible in the logs without keeping what the model wrote.
				console.warn("cloud AI stopped at the output cap", {
					model,
					outputTokens: usage?.candidatesTokenCount ?? 0,
				});
			}
			return {
				text: response.text ?? "",
				usage: {
					promptTokenCount: usage?.promptTokenCount ?? 0,
					candidatesTokenCount: usage?.candidatesTokenCount ?? 0,
					totalTokenCount: usage?.totalTokenCount ?? 0,
				},
			};
		},
	};
}
