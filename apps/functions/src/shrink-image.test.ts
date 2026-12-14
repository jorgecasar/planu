import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
	ImageError,
	MAX_IMAGE_SIDE,
	MAX_INPUT_PIXELS,
	SMALL_IMAGE_BYTES,
	shrinkInlineImage,
} from "./shrink-image.js";

/** A noisy PNG, so it is not tiny once encoded. */
async function picture(width: number, height: number) {
	const noise = randomBytes(width * height * 3);
	const png = await sharp(noise, {
		raw: { width, height, channels: 3 },
	})
		.png()
		.toBuffer();
	return { mimeType: "image/png", data: png.toString("base64") };
}

const sizeOf = async (image: { data: string }) => {
	const { width = 0, height = 0 } = await sharp(
		Buffer.from(image.data, "base64"),
	).metadata();
	return { width, height };
};

describe("shrinkInlineImage", () => {
	it("reduces a large image to the side cap and re-encodes it", async () => {
		const big = await picture(3000, 2000);
		const small = await shrinkInlineImage(big);
		const { width, height } = await sizeOf(small);
		expect(Math.max(width, height)).toBe(MAX_IMAGE_SIDE);
		expect(width / height).toBeCloseTo(1.5, 1);
		expect(small.mimeType).toBe("image/webp");
		expect(small.data.length).toBeLessThan(big.data.length);
	});

	it("passes a small image through untouched", async () => {
		const tiny = await picture(120, 80);
		expect(Buffer.from(tiny.data, "base64").length).toBeLessThanOrEqual(
			SMALL_IMAGE_BYTES,
		);
		expect(await shrinkInlineImage(tiny)).toBe(tiny);
	});

	it("shrinks a heavy file even when its sides are small", async () => {
		const heavy = await picture(900, 900);
		expect(Buffer.from(heavy.data, "base64").length).toBeGreaterThan(
			SMALL_IMAGE_BYTES,
		);
		const result = await shrinkInlineImage(heavy);
		expect(result.data.length).toBeLessThan(heavy.data.length);
	});

	it("rejects something that is not an image", async () => {
		await expect(
			shrinkInlineImage({
				mimeType: "image/png",
				data: Buffer.from("not an image").toString("base64"),
			}),
		).rejects.toBeInstanceOf(ImageError);
	});

	it("refuses to decode more pixels than the bound", async () => {
		// A tiny file that claims a huge bitmap: solid colour compresses to nothing.
		const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 100;
		const huge = await sharp({
			create: {
				width: side,
				height: side,
				channels: 3,
				background: "#fff",
			},
		})
			.png({ compressionLevel: 9 })
			.toBuffer();
		await expect(
			shrinkInlineImage({
				mimeType: "image/png",
				data: huge.toString("base64"),
			}),
		).rejects.toBeInstanceOf(ImageError);
	}, 60_000);

	it("enforces the side cap even when re-encoding does not save bytes", async () => {
		// Solid colour: the PNG is a few hundred bytes, the WebP is not smaller.
		const flat = await sharp({
			create: { width: 2000, height: 20, channels: 3, background: "#fff" },
		})
			.png({ compressionLevel: 9 })
			.toBuffer();
		const result = await shrinkInlineImage({
			mimeType: "image/png",
			data: flat.toString("base64"),
		});
		const { width } = await sizeOf(result);
		expect(width).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
	});

	it("rejects a truncated image whose headers are fine", async () => {
		const full = await picture(120, 80);
		const bytes = Buffer.from(full.data, "base64");
		const truncated = bytes.subarray(0, Math.floor(bytes.length / 2));
		await expect(
			shrinkInlineImage({
				mimeType: "image/png",
				data: truncated.toString("base64"),
			}),
		).rejects.toBeInstanceOf(ImageError);
	});
});
