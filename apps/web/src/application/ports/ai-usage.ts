import { createContext } from "@lit/context";
import type { AiUsage } from "../../domain/ai-usage.js";

/** Records what a cloud generation consumed (ADR 0021). Write-only. */
export interface AiUsagePort {
	record(usage: AiUsage): Promise<void>;
}

export const aiUsageContext = createContext<AiUsagePort | undefined>(
	Symbol("planu-ai-usage"),
);
