import { describe, expect, it } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";

describe(".github/workflows/ci.yml: Sentry organisation (HU-1496)", () => {
	it("creates releases in the planapp organisation", () => {
		const orgs = [...ciYml.matchAll(/SENTRY_ORG:\s*(\S+)/g)].map(
			([, org]) => org,
		);

		expect(orgs).toEqual(["planapp"]);
	});
});
