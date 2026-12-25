import { describe, expect, test } from "vitest";
import { parseSuggestedInfo } from "./suggested-info.js";

const VALID = {
	infoUrlKey: "a".repeat(64),
	infoUrl: "https://example.com/festival",
	links: [],
	sources: [],
	updatedAt: new Date("2026-12-24T10:00:00.000Z"),
	expiresAt: new Date("2027-01-23T10:00:00.000Z"),
};

describe("parseSuggestedInfo with sparse lists", () => {
	test.each(["links", "sources"])("rejects holes in %s", (field) => {
		expect(parseSuggestedInfo(VALID)).not.toBeNull();
		expect(parseSuggestedInfo({ ...VALID, [field]: new Array(1) })).toBeNull();
	});
});
