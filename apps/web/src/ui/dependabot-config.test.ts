import { describe, expect, test } from "vitest";
import dependabotYml from "../../../../.github/dependabot.yml?raw";

// A commented-out line starts with `#`, so neither pattern matches it.
const ECOSYSTEM = /^\s*(?:- )?package-ecosystem:/gm;
const ENTRY_START = /^ {2}- /m;
const COOLDOWN = /^\s+cooldown:[ \t]*\n\s+default-days: 7[ \t]*$/m;

describe(".github/dependabot.yml", () => {
	test("configures a 7-day default cooldown for every ecosystem", () => {
		const entries = dependabotYml.split(ENTRY_START).slice(1);

		expect(entries.length).toBeGreaterThan(0);
		expect(entries).toHaveLength(dependabotYml.match(ECOSYSTEM)?.length ?? 0);
		for (const entry of entries) {
			expect(entry).toMatch(COOLDOWN);
		}
	});
});
