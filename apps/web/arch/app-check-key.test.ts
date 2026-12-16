import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { assertAppCheckKey } from "../app-check-key.js";

/**
 * A deploy must not ship without App Check: with the key empty the client
 * sends no token, and the day the products are switched from Monitoring to
 * Enforced every call of that build would be rejected. The check only bites
 * on the deploy build (production + SENTRY_UPLOAD); DEV, tests and the CI
 * build, which have no key, keep working.
 */
describe("assertAppCheckKey", () => {
	const deploy = {
		command: "build",
		mode: "production",
		upload: true,
	} as const;

	test("fails a deploy build with an empty key", () => {
		expect(() => assertAppCheckKey({ ...deploy, siteKey: "" })).toThrow(
			/VITE_APP_CHECK_SITE_KEY/,
		);
		expect(() => assertAppCheckKey({ ...deploy, siteKey: undefined })).toThrow(
			/VITE_APP_CHECK_SITE_KEY/,
		);
		expect(() => assertAppCheckKey({ ...deploy, siteKey: "  " })).toThrow();
	});

	test("passes a deploy build with a key", () => {
		expect(() => assertAppCheckKey({ ...deploy, siteKey: "k" })).not.toThrow();
	});

	test.each([
		["dev server", { command: "serve", mode: "development", upload: false }],
		["test mode", { command: "serve", mode: "test", upload: false }],
		[
			"build without deploy marker",
			{ command: "build", mode: "production", upload: false },
		],
		[
			"non-production build",
			{ command: "build", mode: "development", upload: true },
		],
	] as const)("does not ask for the key in %s", (_name, ctx) => {
		expect(() => assertAppCheckKey({ ...ctx, siteKey: "" })).not.toThrow();
	});

	test("vite.config.ts calls it", () => {
		const source = readFileSync(
			fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
			"utf8",
		);
		expect(source).toMatch(/assertAppCheckKey\(/);
	});
});
