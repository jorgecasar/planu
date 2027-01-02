/**
 * Extracting event data from an image.
 *
 * The prototype did this with a Genkit flow run on the Next.js server. Here
 * it is resolved on the client with Firebase AI Logic in hybrid mode: Gemini
 * Nano on the device if it is available, Gemini in the cloud if not.
 */

import type { EventPart } from "../../application/ports/ai-model.js";
import {
	dateRules,
	type GeneratedAnalysis,
	KIND_RULE,
	MULTI_EVENT_RULE,
	parseGeneratedEvents,
	TAG_RULE,
	toAnalysis,
} from "../../domain/generated-event.js";
import { shrinkImage } from "./shrink-image.js";

export {
	dateRules,
	type GeneratedAnalysis,
	type GeneratedEvent,
	GenerationError,
	KIND_RULE,
	MAX_GENERATED_TAGS,
	MULTI_EVENT_RULE,
	parseGeneratedEvent,
	parseGeneratedEvents,
	TAG_RULE,
	toAnalysis,
	userTimeZone,
} from "../../domain/generated-event.js";

/**
 * The only thing this module needs: something that receives the message
 * parts and returns text.
 *
 * The dependency is inverted on purpose. Typing Firebase's `GenerativeModel`
 * here would couple the logic to the SDK and force the whole thing to be
 * mocked in the tests; this way the adapter lives in the component and this
 * is tested with a three-line function.
 */
export type GenerateContent = (parts: EventPart[]) => Promise<string>;

/** The link is copied from the source, never made up (GH-785). */
export const INFO_URL_RULE = `- Add "infoUrl" only when the source shows an explicit link starting with http:// or https://: copy it exactly. Otherwise leave it empty. Never invent, guess or complete a URL.`;

/** Reused almost verbatim from the prototype's Genkit flow. */
export function extractionPrompt(today: Date): string {
	return `You are an expert event planner. Extract event details from the provided image.
Analyze the image, which could be a poster, a photo of an event in progress, or a flyer.
Identify the event's title, a detailed description, its location, and start/end dates.

- If the image contains text, prioritize it for extracting details.
- If there is no text, infer the details from the visual context. For example, a picture of a birthday party could be titled "Birthday Celebration".
- If a specific time is not mentioned, you can leave it out.
- Be creative but accurate. The goal is to create a complete and helpful event entry.
${MULTI_EVENT_RULE}
${TAG_RULE}
${INFO_URL_RULE}
${KIND_RULE}
${dateRules(today)}`;
}

/**
 * Flat JSON schema for the browser AI's `responseConstraint`.
 *
 * The on-device model does not see the cloud configuration: without this
 * restriction, Gemini Nano answers in prose and parsing fails.
 */
export const RESPONSE_JSON_SCHEMA = {
	type: "object",
	properties: {
		title: { type: "string" },
		description: { type: "string" },
		location: { type: "string" },
		startDate: { type: "string" },
		endDate: { type: "string" },
		tags: { type: "array", items: { type: "string" } },
		infoUrl: { type: "string" },
		kind: { type: "string", enum: ["multiDay", "window"] },
		shifts: {
			type: "array",
			items: {
				type: "object",
				properties: {
					startDate: { type: "string" },
					endDate: { type: "string" },
					weekdays: { type: "array", items: { type: "integer" } },
					opens: { type: "string" },
					closes: { type: "string" },
				},
				required: ["startDate", "endDate", "weekdays", "opens", "closes"],
			},
		},
		closedDays: { type: "array", items: { type: "string" } },
	},
	required: ["title", "description", "location"],
} as const;

/**
 * What the model is constrained to: a list of those events (HU-784). An
 * array, not `anyOf` object-or-array, because plain arrays are what both the
 * on-device and the cloud schema support for sure; one event is a list of one.
 * The cap lives in the prompt and in the parsing, not in `maxItems`.
 */
export const RESPONSE_LIST_SCHEMA = {
	type: "array",
	items: RESPONSE_JSON_SCHEMA,
} as const;

/** Encodes the file as base64 without dumping it whole onto the call stack. */
export async function fileToBase64(file: File): Promise<string> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/** Asks the model for the event data shown in the image: one or several. */
export async function generateEventFromImage(
	generate: GenerateContent,
	file: File,
	today: Date = new Date(),
): Promise<GeneratedAnalysis> {
	// Cost follows the image's dimensions: shrink it before it leaves.
	const image = await shrinkImage(file);
	const text = await generate([
		{ text: extractionPrompt(today) },
		{ inlineData: { mimeType: image.type, data: await fileToBase64(image) } },
	]);

	return toAnalysis(parseGeneratedEvents(text));
}
