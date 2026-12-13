import { expect, test } from "vitest";
import { CLOUD_IMAGE_MAX_SIDE, fitWithin } from "./image-downscale.js";

test("the long side is capped at 1280 px, keeping the ratio", () => {
	expect(CLOUD_IMAGE_MAX_SIDE).toBe(1280);
	expect(fitWithin(4000, 2000)).toEqual({ width: 1280, height: 640 });
	expect(fitWithin(2000, 4000)).toEqual({ width: 640, height: 1280 });
});

test("an image that already fits is left alone, never enlarged", () => {
	expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
	expect(fitWithin(1280, 1280)).toEqual({ width: 1280, height: 1280 });
});

test("a side never rounds down to zero", () => {
	expect(fitWithin(10000, 1)).toEqual({ width: 1280, height: 1 });
});

test("a non-positive size is refused", () => {
	expect(() => fitWithin(0, 100)).toThrow();
	expect(() => fitWithin(100, Number.NaN)).toThrow();
});
