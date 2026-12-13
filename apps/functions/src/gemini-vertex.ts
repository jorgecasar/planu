import { GoogleGenAI } from "@google/genai";
import type { CloudPart, GeminiClient } from "./generate-with-cloud-ai.js";

/**
 * Vertex AI "eu" multi-region: the data is processed inside the EU. The
 * regional endpoints (europe-west1 and the rest) answer 404 for the current
 * Gemini models (checked 2026-12-13), so the function itself stays in
 * europe-west1 but the model is called here.
 */
export const CLOUD_AI_LOCATION = "eu";
const CLOUD_AI_BASE_URL = "https://aiplatform.eu.rep.googleapis.com/";

/** Vertex mode with Application Default Credentials: no API key anywhere. */
export function vertexClientOptions(project: string) {
	return {
		vertexai: true,
		project,
		location: CLOUD_AI_LOCATION,
		httpOptions: { baseUrl: CLOUD_AI_BASE_URL },
	} as const;
}

/** The one place that knows the SDK. */
export function createVertexGemini(options: { project: string }): GeminiClient {
	const ai = new GoogleGenAI(vertexClientOptions(options.project));
	return {
		async generate({ model, parts, responseSchema }) {
			const response = await ai.models.generateContent({
				model,
				contents: [{ role: "user", parts: parts as CloudPart[] }],
				...(responseSchema
					? {
							config: {
								responseMimeType: "application/json",
								responseJsonSchema: responseSchema,
							},
						}
					: {}),
			});
			const usage = response.usageMetadata;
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
