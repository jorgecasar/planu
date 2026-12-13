import { createContext } from "@lit/context";
import type { EventPart } from "./ai-model.js";

export interface CloudAiUsage {
	model: string;
	promptTokenCount: number;
	candidatesTokenCount: number;
	totalTokenCount: number;
}

/**
 * Cloud generation through the server (ADR 0003, 0021). The last resort: it
 * is only called when the device has no built-in AI and the account is
 * premium. The server records the usage; the client has no say in it.
 */
export interface CloudAiPort {
	generate(input: {
		parts: EventPart[];
		/** JSON schema the answer must follow. */
		responseSchema?: object;
	}): Promise<{ text: string; usage: CloudAiUsage }>;
}

export const cloudAiContext = createContext<CloudAiPort | undefined>(
	Symbol("planu-cloud-ai"),
);
