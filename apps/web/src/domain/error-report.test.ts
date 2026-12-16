import { expect, test } from "vitest";
import { toReportableError } from "./error-report.js";

test("keeps the error name and drops the message, which may carry content", () => {
	const original = new TypeError("Fiesta de ana@example.com en Calle Mayor 3");
	const safe = toReportableError(original, "ai-cover-upload");
	expect(safe.name).toBe("TypeError");
	expect(safe.message).toBe("handled failure: ai-cover-upload");
	expect(JSON.stringify([safe.name, safe.message, safe.stack])).not.toContain(
		"ana@example.com",
	);
	expect(safe.cause).toBeUndefined();
});

test("a non-error value, or an odd name, becomes a plain Error", () => {
	expect(toReportableError("secret text", "x").name).toBe("Error");
	const odd = Object.assign(new Error("m"), { name: "ana@example.com" });
	expect(toReportableError(odd, "x").name).toBe("Error");
});
