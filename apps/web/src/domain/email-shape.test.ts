import { expect, test } from "vitest";
import { looksLikeEmail } from "./email-shape.js";

test("accepts a normal address and a subdomain", () => {
	expect(looksLikeEmail("ana@example.com")).toBe(true);
	expect(looksLikeEmail("ana.p+tag@mail.example.co.uk")).toBe(true);
});

test.each([
	"",
	"ana",
	"ana@",
	"@example.com",
	"ana@example",
	"ana@.com",
	"ana@example.",
	"a@b@example.com",
	"ana @example.com",
	"ana@exa mple.com",
])("rejects %j", (value) => {
	expect(looksLikeEmail(value)).toBe(false);
});

test("rejects an over-long value without scanning it as a pattern", () => {
	const long = `${"a".repeat(300)}@example.com`;
	const started = performance.now();
	expect(looksLikeEmail(long)).toBe(false);
	expect(looksLikeEmail(`a@${".".repeat(50_000)}x`)).toBe(false);
	expect(performance.now() - started).toBeLessThan(200);
});
