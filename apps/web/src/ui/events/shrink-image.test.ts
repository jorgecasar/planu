import { expect, test } from "vitest";
import {
	MAX_IMAGE_SIDE,
	SMALL_IMAGE_BYTES,
	shrinkImage,
} from "./shrink-image.js";

/** A real PNG of the given size, noisy enough not to compress to nothing. */
async function picture(width: number, height: number): Promise<File> {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no 2d context");
	for (let x = 0; x < width; x += 8) {
		context.fillStyle = `hsl(${(x * 7) % 360} 80% 50%)`;
		context.fillRect(x, 0, 8, height);
	}
	const blob = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("no blob"))),
			"image/png",
		),
	);
	return new File([blob], "cartel.png", { type: "image/png" });
}

async function sizeOf(file: File): Promise<{ w: number; h: number }> {
	const bitmap = await createImageBitmap(file);
	const size = { w: bitmap.width, h: bitmap.height };
	bitmap.close();
	return size;
}

test("a large image is reduced to the longest-side cap and re-encoded", async () => {
	const big = await picture(3000, 2000);
	const small = await shrinkImage(big);

	const { w, h } = await sizeOf(small);
	expect(Math.max(w, h)).toBe(MAX_IMAGE_SIDE);
	// The aspect ratio survives: 3:2.
	expect(w / h).toBeCloseTo(1.5, 1);
	expect(["image/webp", "image/jpeg"]).toContain(small.type);
	expect(small.size).toBeLessThan(big.size);
});

test("an image that is already small is sent unchanged", async () => {
	const tiny = await picture(400, 300);
	expect(tiny.size).toBeLessThanOrEqual(SMALL_IMAGE_BYTES);
	expect(await shrinkImage(tiny)).toBe(tiny);
});

test("something that is not a readable image is returned as it came", async () => {
	const broken = new File([new Uint8Array([1, 2, 3])], "x.png", {
		type: "image/png",
	});
	expect(await shrinkImage(broken)).toBe(broken);
});

test("an image is never made larger by the shrinking", async () => {
	const wide = await picture(1100, 100);
	const result = await shrinkImage(wide);
	expect(result.size).toBeLessThanOrEqual(wide.size);
});
