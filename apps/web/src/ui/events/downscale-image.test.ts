import { expect, test, vi } from "vitest";
import { type ImageCodec, prepareImagesForCloud } from "./downscale-image.js";

const base64 = (text: string) => btoa(text);

function codec(over: Partial<ImageCodec> = {}): ImageCodec {
	return {
		measure: vi.fn(async () => ({ width: 4000, height: 2000 })),
		recompress: vi.fn(async () => new Blob(["small-jpeg"])),
		...over,
	};
}

test("text parts pass through untouched and no image work is done", async () => {
	const c = codec();
	const parts = [{ text: "hola" }];

	expect(await prepareImagesForCloud(parts, c)).toEqual(parts);
	expect(c.measure).not.toHaveBeenCalled();
});

test("an image is shrunk to 1280 px on the long side and recompressed as JPEG 0.8", async () => {
	const c = codec();

	const [part] = await prepareImagesForCloud(
		[{ inlineData: { mimeType: "image/png", data: base64("big-png") } }],
		c,
	);

	expect(c.recompress).toHaveBeenCalledWith(
		expect.any(Blob),
		{ width: 1280, height: 640 },
		0.8,
	);
	expect(part).toEqual({
		inlineData: { mimeType: "image/jpeg", data: base64("small-jpeg") },
	});
});

test("the original bytes are what gets measured", async () => {
	const c = codec();
	await prepareImagesForCloud(
		[{ inlineData: { mimeType: "image/webp", data: base64("original") } }],
		c,
	);
	const blob = (c.measure as ReturnType<typeof vi.fn>).mock
		.calls[0]?.[0] as Blob;
	expect(await blob.text()).toBe("original");
	expect(blob.type).toBe("image/webp");
});

test("an image that cannot be decoded is never sent as it was", async () => {
	const c = codec({
		measure: vi.fn(async () => {
			throw new Error("bad image");
		}),
	});

	await expect(
		prepareImagesForCloud(
			[{ inlineData: { mimeType: "image/png", data: base64("x") } }],
			c,
		),
	).rejects.toThrow("bad image");
});
