import { describe, expect, test } from "vitest";

type UsernameRejectionReason =
	| "too-short"
	| "too-long"
	| "invalid-characters"
	| "leading-separator"
	| "trailing-separator"
	| "consecutive-separators"
	| "reserved-name";

type UsernameResult =
	| { ok: true; username: string }
	| { ok: false; reason: UsernameRejectionReason };

type UsernameModule = {
	validateUsername: (value: string) => UsernameResult;
};

// Typed as `string`, so the typecheck does not depend on the module existing.
const MODULE_PATH: string = "./username.js";

const CASES: [string, UsernameResult][] = [
	["", { ok: false, reason: "too-short" }],
	["a", { ok: false, reason: "too-short" }],
	["a".repeat(31), { ok: false, reason: "too-long" }],
	["ana@x", { ok: false, reason: "invalid-characters" }],
	["ana x", { ok: false, reason: "invalid-characters" }],
	[".ana", { ok: false, reason: "leading-separator" }],
	["_ana", { ok: false, reason: "leading-separator" }],
	["ana.", { ok: false, reason: "trailing-separator" }],
	["ana_", { ok: false, reason: "trailing-separator" }],
	["an..a", { ok: false, reason: "consecutive-separators" }],
	["an__a", { ok: false, reason: "consecutive-separators" }],
	["a..b", { ok: false, reason: "consecutive-separators" }],
	["a__b", { ok: false, reason: "consecutive-separators" }],
	["admin", { ok: false, reason: "reserved-name" }],
	["api", { ok: false, reason: "reserved-name" }],
	["app", { ok: false, reason: "reserved-name" }],
	["help", { ok: false, reason: "reserved-name" }],
	["login", { ok: false, reason: "reserved-name" }],
	["planu", { ok: false, reason: "reserved-name" }],
	["settings", { ok: false, reason: "reserved-name" }],
	["support", { ok: false, reason: "reserved-name" }],
	["Ana", { ok: true, username: "ana" }],
	["An.Ana", { ok: true, username: "an.ana" }],
];

describe("validateUsername parity with the web domain copy", () => {
	test("exports validateUsername", async () => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"validateUsername",
		);
	});

	test.each<[string, UsernameResult]>(CASES)("%j", async (input, expected) => {
		await expect(import(MODULE_PATH)).resolves.toHaveProperty(
			"validateUsername",
		);
		const functionsModule = (await import(MODULE_PATH)) as UsernameModule;
		const webModule = (await import(
			new URL("../../web/src/domain/username.ts", import.meta.url).href
		)) as UsernameModule;
		const { validateUsername: functionsValidate } = functionsModule;
		const { validateUsername: webValidate } = webModule;
		const functionsResult = functionsValidate(input);
		const webResult = webValidate(input);
		expect(functionsResult).toEqual(expected);
		expect(functionsResult).toEqual(webResult);
	});
});
