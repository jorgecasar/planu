/**
 * Strips the code fence many models wrap the JSON in. It happens even when
 * structured output is requested, especially in smaller models.
 *
 * Shared by `generate-event.ts` and `suggest-tags.ts`: the same model, the
 * same tic. Duplicating it would be exactly the drift a T23 review asked to
 * avoid. Its own module so the editor's tag suggestions do not pull the whole
 * event generator into the editor's first paint (#798).
 */
export function stripCodeFence(text: string): string {
	const trimmed = text.trim();
	if (!trimmed.startsWith("```")) return trimmed;
	return trimmed
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/```$/, "")
		.trim();
}
