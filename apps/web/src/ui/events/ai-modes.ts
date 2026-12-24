import { msg } from "@lit/localize";

/**
 * The AI options of the "New event" page (#761), one input each; a picture
 * is only previewed until the person confirms. A future "from a link" mode
 * goes here, with its title in `modeTitle` and its input in the generator.
 * Apart from the generator so the page can list them without loading it.
 */
export const AI_MODES = ["image", "text"] as const;
export type AiMode = (typeof AI_MODES)[number];

/** Which inputs the generator offers: one AI mode, or `both`. */
export type GeneratorMode = "both" | AiMode;

/**
 * The name of each way to create an event with AI: the option on the "New
 * event" page and the legend once chosen, so both always say the same.
 */
export function modeTitle(mode: GeneratorMode): string {
	if (mode === "image") return msg("From a poster or flyer");
	if (mode === "text") return msg("From a text");
	return msg("Fill in with AI");
}
