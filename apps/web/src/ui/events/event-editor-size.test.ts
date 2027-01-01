// Covers the event editor's size limit.
import { expect, test } from "vitest";

test("event-editor.ts has fewer than 500 lines", async () => {
	const source = await import("./event-editor.ts?raw");
	const text = (source as { default: string }).default;
	const lineCount = text.split("\n").length;

	expect(lineCount).toBeLessThan(500);
});
