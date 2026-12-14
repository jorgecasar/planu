import sharp from "sharp";

/**
 * Shrinks an inline image before it reaches the cloud model (ADR 0028).
 *
 * The model bills images by tokens and tokens follow the dimensions, not the
 * file size. The web app already shrinks before sending; this is the same rule
 * on the server, for a client that does not (an old tab, a manipulated one, a
 * future public API). The two use the same numbers.
 */

/** Longest side, in pixels, after shrinking. */
export const MAX_IMAGE_SIDE = 1024;

/** Under this and within the side cap, the image is passed through. */
export const SMALL_IMAGE_BYTES = 300 * 1024;

/** Decoding is bounded: a small file can still expand to a huge bitmap. */
export const MAX_INPUT_PIXELS = 40_000_000;

const QUALITY = 80;

export interface InlineImage {
	mimeType: string;
	/** base64 */
	data: string;
}

/** The image cannot be read: the caller turns this into invalid-argument. */
export class ImageError extends Error {}

export async function shrinkInlineImage(
	image: InlineImage,
): Promise<InlineImage> {
	try {
		const input = Buffer.from(image.data, "base64");
		const decoder = () =>
			sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
		const { width = 0, height = 0 } = await decoder().metadata();
		const withinCap = Math.max(width, height) <= MAX_IMAGE_SIDE;
		if (withinCap && input.length <= SMALL_IMAGE_BYTES) {
			// Headers can be fine on a truncated file: decode it to be sure it
			// is readable (cheap, it is small) before anything is spent on it.
			await decoder().stats();
			return image;
		}

		const output = await decoder()
			.rotate()
			.resize({
				width: MAX_IMAGE_SIDE,
				height: MAX_IMAGE_SIDE,
				fit: "inside",
				withoutEnlargement: true,
			})
			.webp({ quality: QUALITY })
			.toBuffer();
		// A heavy file with small sides may not get smaller: keep the original
		// then. Never when the sides are over the cap: the dimension cap is the
		// point, whatever the bytes.
		if (withinCap && output.length >= input.length) return image;
		return { mimeType: "image/webp", data: output.toString("base64") };
	} catch (cause) {
		throw new ImageError("The image could not be read", { cause });
	}
}
