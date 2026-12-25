import { msg } from "@lit/localize";
import { CloudAiError } from "../../application/ports/cloud-ai.js";
import { PageReadError } from "../../application/ports/page-reader.js";
import type { AiFailureReason } from "../../domain/ai-failure.js";
import { explainPageReason } from "../../domain/page-read-error.js";
import { GenerationError } from "./generate-event.js";
import { TextInputError } from "./generate-from-text.js";

/**
 * What to tell the person in front of the screen when something fails.
 *
 * The three cases are different and lead to different actions: what they
 * pasted isn't valid, no event could be extracted, or the AI isn't
 * available. A single message for all three forces them to guess what to
 * do.
 *
 * `modelReady` decides the middle case, and it's not theoretical: measured
 * against Gemini Nano, a text with no event at all —"Remember to buy milk
 * and batteries"— makes the model **throw an error** instead of answering
 * with the empty title it's asked for. Without this, that text would
 * announce an AI failure that isn't real.
 */
function explainCloudReason(reason: AiFailureReason): string | undefined {
	switch (reason) {
		case "app-check":
			return msg(
				"The cloud could not verify this app. Reload the page and try again; if it keeps failing, create the event by hand.",
			);
		case "signed-out":
			return msg(
				"Your session has expired. Sign in again to generate events with AI.",
			);
		case "not-allowed":
			return msg(
				"Generating events in the cloud is a premium feature. You can still create the event by hand.",
			);
		case "daily-cap":
			return msg(
				"You have reached the limit of AI generations for now. Try again later or create the event by hand.",
			);
		case "too-large":
			return msg(
				"That text or image is too large for the cloud. Use a shorter text or a smaller image.",
			);
		case "offline":
			return msg(
				"You seem to be offline. Check your connection and try again.",
			);
		case "service":
			return msg(
				"The AI service is not responding right now. Try again in a few minutes or create the event by hand.",
			);
		case "blocked":
			return msg(
				"The AI declined to process that content. Change the text or image and try again, or create the event by hand.",
			);
		case "unknown":
			return undefined;
	}
}

export function explainFailure(state: {
	cause: unknown;
	unreadable: string;
	modelReady: boolean;
}): string {
	if (state.cause instanceof TextInputError) {
		return state.cause.reason === "too-long"
			? msg(
					"That text is too long. Leave just the part that describes the event.",
				)
			: msg("Paste the text of the event first.");
	}

	if (state.cause instanceof PageReadError) {
		return explainPageReason(state.cause.reason);
	}

	if (state.cause instanceof CloudAiError) {
		const specific = explainCloudReason(state.cause.reason);
		if (specific) return specific;
	}

	if (state.cause instanceof GenerationError || state.modelReady) {
		return state.unreadable;
	}

	return msg(
		"Event generation is unavailable right now. You can still create the event by hand.",
	);
}
