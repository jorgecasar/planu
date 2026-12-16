import { describe, expect, it } from "vitest";
import { asError } from "./log-error.js";

describe("asError", () => {
	it("returns an Error untouched, stack included", () => {
		const original = new Error("boom");
		expect(asError(original)).toBe(original);
	});

	it("wraps anything else without copying its content", () => {
		const wrapped = asError({ text: "private event description" });
		expect(wrapped).toBeInstanceOf(Error);
		expect(wrapped.stack).toBeTruthy();
		expect(JSON.stringify([wrapped.message, wrapped.stack])).not.toContain(
			"private",
		);
	});
});
