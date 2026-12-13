import { GoogleGenAI } from "@google/genai";
import type { CloudPart, GeminiClient } from "./generate-with-cloud-ai.js";

/** The one place that knows the SDK. */
export function createVertexGemini(options: {
	project: string;
	location: string;
}): GeminiClient {
	// Vertex mode with Application Default Credentials: no API key anywhere.
	const ai = new GoogleGenAI({
		vertexai: true,
		project: options.project,
		location: options.location,
	});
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
