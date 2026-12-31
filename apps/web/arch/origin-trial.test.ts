import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const html = readFileSync(new URL("../app.html", import.meta.url), "utf8");

/**
 * Chrome origin trial token layout: version (1 byte), signature (64), payload
 * length (4) and the JSON payload. A wrong origin or feature fails silently in
 * the browser, so it has to fail here. The expiry is not compared with today:
 * that would turn CI red on a date instead of on a change.
 */
function payloads(): { origin: string; feature: string }[] {
	const tags = html.matchAll(
		/<meta\s+http-equiv="origin-trial"\s+content="([^"]+)"/g,
	);
	return Array.from(tags, ([, token = ""]) =>
		JSON.parse(Buffer.from(token, "base64").subarray(69).toString("utf8")),
	);
}

describe("app.html origin trial", () => {
	test("enables WebMCP for the production origin only", () => {
		expect(payloads()).toEqual([
			expect.objectContaining({
				origin: "https://planu-app.web.app:443",
				feature: "WebMCP",
			}),
		]);
		expect(payloads()[0]).not.toHaveProperty("isSubdomain");
		expect(payloads()[0]).not.toHaveProperty("isThirdParty");
	});
});
