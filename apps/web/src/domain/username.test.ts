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
	validateUsername?: (value: string) => UsernameResult;
};

const MODULE = "./username.js";

async function loadValidator(): Promise<UsernameModule> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as UsernameModule;
	} catch {
		// Module does not exist yet before implementation.
		return {};
	}
}

const accepted: [string, string][] = [
	["ana", "ana"],
	["Ana", "ana"],
	["ANA", "ana"],
	["An.Ana", "an.ana"],
	["a_b", "a_b"],
	["a.b_1", "a.b_1"],
	["a1b2", "a1b2"],
	["1a2", "1a2"],
	["abc", "abc"],
	["abcdefghijklmnopqrstuvwxyz1234", "abcdefghijklmnopqrstuvwxyz1234"],
	["administrator", "administrator"],
	["myapp", "myapp"],
	["adminx", "adminx"],
];

const rejected: [string, UsernameRejectionReason][] = [
	["", "too-short"],
	["a", "too-short"],
	["ab", "too-short"],
	["a".repeat(31), "too-long"],
	["ana@x", "invalid-characters"],
	["ana x", "invalid-characters"],
	["ana!", "invalid-characters"],
	[".ana", "leading-separator"],
	["ana.", "trailing-separator"],
	["_ana", "leading-separator"],
	["ana_", "trailing-separator"],
	["an..a", "consecutive-separators"],
	["an__a", "consecutive-separators"],
	["a..b", "consecutive-separators"],
	["a__b", "consecutive-separators"],
	["admin", "reserved-name"],
	["ADMIN", "reserved-name"],
	["Admin", "reserved-name"],
	["planu", "reserved-name"],
	["PLANU", "reserved-name"],
	["support", "reserved-name"],
	["help", "reserved-name"],
	["api", "reserved-name"],
	["app", "reserved-name"],
	["settings", "reserved-name"],
	["login", "reserved-name"],
];

describe("validateUsername", () => {
	test.each<[string, string]>(accepted)(
		"accepts %j and normalises it to %j",
		async (input, expected) => {
			const { validateUsername } = await loadValidator();
			expect(validateUsername).toBeDefined();
			if (!validateUsername) return;
			expect(typeof validateUsername).toBe("function");
			expect(validateUsername(input)).toEqual({
				ok: true,
				username: expected,
			});
		},
	);

	test.each<[string, UsernameRejectionReason]>(rejected)(
		"rejects %j with %s",
		async (input, expectedReason) => {
			const { validateUsername } = await loadValidator();
			expect(validateUsername).toBeDefined();
			if (!validateUsername) return;
			const result = validateUsername(input);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.reason).toBe(expectedReason);
		},
	);
});
