import type { EventPart } from "../application/ports/ai-model.js";

/**
 * A part in the shape Firebase AI 3 asks for: every part carries its own
 * `type`. The port's `EventPart` stays free of the SDK, so the tag is added
 * here and nowhere else.
 */
export type SdkPart =
	| { type: "text"; text: string }
	| {
			type: "inlineData";
			inlineData: { mimeType: string; data: string };
	  };

export function toSdkParts(parts: EventPart[]): SdkPart[] {
	return parts.map((part) =>
		"text" in part
			? { type: "text", text: part.text }
			: { type: "inlineData", inlineData: part.inlineData },
	);
}
