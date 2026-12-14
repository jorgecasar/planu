import { expect, test } from "vitest";
import {
	MAX_IMAGE_SIDE as webSide,
	SMALL_IMAGE_BYTES as webSmall,
} from "../src/ui/events/shrink-image.js";

/**
 * The browser and the function shrink images by the same rule (ADR 0028);
 * functions cannot import the web app. This fails when the numbers drift.
 */
const server = await import(
	new URL("../../functions/src/shrink-image.ts", import.meta.url).href
);

test("the web app and the function share the same image limits", () => {
	expect(server.MAX_IMAGE_SIDE).toBe(webSide);
	expect(server.SMALL_IMAGE_BYTES).toBe(webSmall);
});
