import { describe, expect, it } from "vitest";
import { parseCliArgs } from "./cli-args.js";

describe("parseCliArgs", () => {
	it("reads the mode", () => {
		expect(parseCliArgs(["--dry-run"])).toEqual({ mode: "dry-run" });
		expect(parseCliArgs(["--apply"])).toEqual({ mode: "apply" });
		expect(parseCliArgs(["--rollback"])).toEqual({ mode: "rollback" });
	});

	it("reads an optional positive limit", () => {
		expect(parseCliArgs(["--apply", "--limit=2"])).toEqual({
			mode: "apply",
			limit: 2,
		});
		expect(parseCliArgs(["--limit", "1", "--dry-run"])).toEqual({
			mode: "dry-run",
			limit: 1,
		});
	});

	it("refuses no mode, two modes, unknown flags and a bad limit", () => {
		expect(() => parseCliArgs([])).toThrow(/usage/);
		expect(() => parseCliArgs(["--apply", "--rollback"])).toThrow(/usage/);
		expect(() => parseCliArgs(["--apply", "--force"])).toThrow(/--force/);
		expect(() => parseCliArgs(["--apply", "--limit=0"])).toThrow(/limit/);
		expect(() => parseCliArgs(["--apply", "--limit"])).toThrow(/limit/);
	});
});
