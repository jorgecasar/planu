/**
 * Shrinks an image before it goes to cloud AI.
 *
 * The model bills an image by tokens, and tokens follow its dimensions, not
 * its file size: a 12-megapixel phone photo costs far more than the same
 * poster at 1024 px, with no gain in what the model can read. The server
 * keeps a hard cap on size; this keeps the common case cheap and fast.
 *
 * Never fails: anything that cannot be decoded or re-encoded goes out as it
 * came, and the server decides.
 */

/** Longest side, in pixels, after shrinking. Enough to read a poster. */
export const MAX_IMAGE_SIDE = 1024;

/** Under this and within the side cap, the file is sent untouched. */
export const SMALL_IMAGE_BYTES = 300 * 1024;

const QUALITY = 0.8;

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
	return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

export async function shrinkImage(file: File): Promise<File> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		// Cannot be decoded here: upload the original.
		return file;
	}

	try {
		const longest = Math.max(bitmap.width, bitmap.height);
		if (longest <= MAX_IMAGE_SIDE && file.size <= SMALL_IMAGE_BYTES) {
			return file;
		}

		const scale = Math.min(1, MAX_IMAGE_SIDE / longest);
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const context = canvas.getContext("2d");
		if (!context) return file;
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

		// WebP is smaller; browsers that cannot encode it hand back PNG, and
		// then JPEG is the next best.
		let blob = await encode(canvas, "image/webp");
		if (blob?.type !== "image/webp") blob = await encode(canvas, "image/jpeg");
		if (!blob || blob.size >= file.size) return file;

		const extension = blob.type === "image/webp" ? "webp" : "jpg";
		const name = file.name.replace(/\.[^.]+$/, "") || "image";
		return new File([blob], `${name}.${extension}`, { type: blob.type });
	} catch {
		// Shrinking only saves cost: upload the original.
		return file;
	} finally {
		bitmap.close();
	}
}
