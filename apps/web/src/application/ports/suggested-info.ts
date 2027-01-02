import { createContext } from "@lit/context";
import type { SuggestedInfo } from "../../domain/suggested-info.js";

/** Suggested information of a public event (ADR 0035). */
export interface SuggestedInfoPort {
	/** The shared cached entry, or `null` when there is no usable one. */
	readCached(infoUrl: string): Promise<SuggestedInfo | null>;
	/** Asks the server to generate the suggestion for this event. */
	requestGeneration(eventId: string): Promise<void>;
}

// `Symbol.for`: the key stays the same even if this module is evaluated twice.
export const suggestedInfoContext = createContext<
	SuggestedInfoPort | undefined
>(Symbol.for("planu-suggested-info"));
