import type { EventPart } from "../../application/ports/ai-model.js";
import {
	CLOUD_IMAGE_QUALITY,
	fitWithin,
} from "../../domain/image-downscale.js";

/** The browser's image machinery, apart so the logic can be tested without it. */
export interface ImageCodec {
	measure(blob: Blob): Promise<{ width: number; height: number }>;
	recompress(
		blob: Blob,
		size: { width: number; height: number },
		quality: number,
	): Promise<Blob>;
}

const browserCodec: ImageCodec = {
	async measure(blob) {
		const bitmap = await createImageBitmap(blob);
		const { width, height } = bitmap;
		bitmap.close();
		return { width, height };
	},
	async recompress(blob, { width, height }, quality) {
		const bitmap = await createImageBitmap(blob);
		try {
			const canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext("2d");
			if (!context) throw new Error("No 2D canvas available");
			context.drawImage(bitmap, 0, 0, width, height);
			return await canvas.convertToBlob({ type: "image/jpeg", quality });
		} finally {
			bitmap.close();
		}
	},
};

function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

function fromBase64(data: string): Uint8Array<ArrayBuffer> {
	const binary = atob(data);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/**
 * Before anything leaves the device: every image is shrunk (long side at most
 * 1280 px) and recompressed as JPEG 0.8. Nothing else is uploaded, and an
 * image that cannot be decoded is an error, never sent as it was.
 */
export async function prepareImagesForCloud(
	parts: EventPart[],
	codec: ImageCodec = browserCodec,
): Promise<EventPart[]> {
	return Promise.all(
		parts.map(async (part): Promise<EventPart> => {
			if (!("inlineData" in part)) return part;
			const original = new Blob([fromBase64(part.inlineData.data)], {
				type: part.inlineData.mimeType,
			});
			const { width, height } = await codec.measure(original);
			const shrunk = await codec.recompress(
				original,
				fitWithin(width, height),
				CLOUD_IMAGE_QUALITY,
			);
			return {
				inlineData: {
					mimeType: "image/jpeg",
					data: toBase64(new Uint8Array(await shrunk.arrayBuffer())),
				},
			};
		}),
	);
}
