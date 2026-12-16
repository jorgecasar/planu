import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FUNCTIONS_REGION } from "./region.js";

// Alerts as code (HU-666): the policies under ops/alerts are applied by hand
// with gcloud, so this only checks that they are well-formed and consistent.
const dir = join(import.meta.dirname, "..", "..", "..", "ops", "alerts");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

const load = (name: string): Record<string, unknown> =>
	JSON.parse(readFileSync(join(dir, name), "utf8"));

describe("ops/alerts policies", () => {
	it("ships the two Cloud Monitoring policies", () => {
		expect(files).toEqual([
			"functions-ai-error-rate.json",
			"functions-error-logs.json",
		]);
	});

	it.each(files)("%s parses and has the required keys", (name) => {
		const policy = load(name);
		expect(typeof policy["displayName"]).toBe("string");
		expect(policy["combiner"]).toBe("OR");
		expect(policy["enabled"]).toBe(true);
		const conditions = policy["conditions"] as unknown[];
		expect(Array.isArray(conditions)).toBe(true);
		expect(conditions.length).toBeGreaterThan(0);
	});

	it.each(files)("%s has no hardcoded channel or project id", (name) => {
		const text = readFileSync(join(dir, name), "utf8");
		expect(text).not.toContain("notificationChannels");
		expect(text).not.toMatch(/projects\//);
		expect(text).not.toMatch(/token|secret/i);
	});

	it("the log alert matches ERROR+ of Gen2 functions in the pinned region", () => {
		const policy = load("functions-error-logs.json");
		const text = JSON.stringify(policy);
		expect(text).toContain("conditionMatchedLog");
		expect(text).toContain('resource.type=\\"cloud_run_revision\\"');
		expect(text).toContain(
			`resource.labels.location=\\"${FUNCTIONS_REGION}\\"`,
		);
		expect(text).toContain("severity>=ERROR");
		expect(
			(policy["alertStrategy"] as { notificationRateLimit?: unknown })
				.notificationRateLimit,
		).toBeDefined();
	});

	it("the AI alert is a 5xx ratio on generatewithcloudai", () => {
		const text = JSON.stringify(load("functions-ai-error-rate.json"));
		expect(text).toContain("conditionThreshold");
		expect(text).toContain("run.googleapis.com/request_count");
		expect(text).toContain('service_name=\\"generatewithcloudai\\"');
		expect(text).toContain("denominatorFilter");
		expect(text).toContain("5xx");
		expect(text).toContain(`location=\\"${FUNCTIONS_REGION}\\"`);
	});
});
