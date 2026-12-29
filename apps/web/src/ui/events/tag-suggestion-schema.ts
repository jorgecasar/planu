/**
 * Flat JSON schema for `responseConstraint`: a single key, an array of text.
 * Apart from `suggest-tags.ts`, which loads only when suggestions are asked
 * for, because the model session needs it earlier.
 */
export const TAG_SUGGESTION_SCHEMA = {
	type: "object",
	properties: { tags: { type: "array", items: { type: "string" } } },
	required: ["tags"],
} as const;
