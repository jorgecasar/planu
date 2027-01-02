import { expect, test } from "vitest";

/**
 * The web unit-test suite must run in America/Santiago regardless of how
 * vitest is invoked or what time zone the host machine uses.
 */
test("the browser runs in America/Santiago without relying on TZ in the caller", () => {
	expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
		"America/Santiago",
	);
	expect(new Date(2026, 5, 12).getTimezoneOffset()).toBe(240);
});
