import { expect, test } from "vitest";
import { normalizeInfoUrl, suggestedInfoSchema } from "./suggested-info.js";

test("stores infoUrl normalized, without tracking parameters", () => {
	const result = suggestedInfoSchema.shape.infoUrl.safeParse(
		"https://example.com/event/?utm_source=ana&id=1#me",
	);

	expect(result.data).toBe("https://example.com/event?id=1");
});

test("sorts the query without re-encoding it or reordering repeated names", () => {
	expect(normalizeInfoUrl("https://example.com/?q=a%20b&flag&a=2&a=1")).toBe(
		"https://example.com/?a=2&a=1&flag&q=a%20b",
	);
});
