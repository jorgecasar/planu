/** Longest side, in pixels, of an image sent to the cloud (HU-571). */
export const CLOUD_IMAGE_MAX_SIDE = 1280;

/** JPEG quality used when recompressing for the cloud. */
export const CLOUD_IMAGE_QUALITY = 0.8;

/**
 * The size an image gets before leaving the device: the long side capped at
 * `max`, the ratio kept, never enlarged.
 */
export function fitWithin(
	width: number,
	height: number,
	max: number = CLOUD_IMAGE_MAX_SIDE,
): { width: number; height: number } {
	if (!(width > 0) || !(height > 0)) throw new Error("Invalid image size");
	const scale = Math.min(1, max / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
}
