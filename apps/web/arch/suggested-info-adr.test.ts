import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const ADR_DIR = join(ROOT, "docs/adr");
const ADR_README = join(ADR_DIR, "README.md");
const BACKEND_JSON = join(ROOT, "docs/backend.json");

const NEW_ADR_PATTERN = /^00(?:3[5-9]|[4-9]\d)-.+\.md$/;

function findSuggestedInfoAdr(): { name: string; content: string } | null {
	if (!existsSync(ADR_DIR)) return null;
	const candidates = readdirSync(ADR_DIR)
		.filter((name) => NEW_ADR_PATTERN.test(name))
		.sort();
	for (const name of candidates) {
		const content = readFileSync(join(ADR_DIR, name), "utf8");
		if (content.includes("infoUrl")) {
			return { name, content };
		}
	}
	return null;
}

function readEventSchema() {
	const raw = JSON.parse(readFileSync(BACKEND_JSON, "utf8")) as {
		entities: {
			Event: {
				properties: Record<string, { type?: string; default?: unknown }>;
				required?: string[];
			};
		};
	};
	return raw.entities.Event;
}

describe("HU-855 suggested info ADR", () => {
	test("adds a new ADR (0035+) indexed in docs/adr/README.md", () => {
		const adr = findSuggestedInfoAdr();
		const readme = readFileSync(ADR_README, "utf8");

		expect(adr).not.toBeNull();
		expect(readme).toContain(adr?.name ?? "");
	});

	test("documents that it only fills infoUrl", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/infoUrl/);
		expect(adr?.content ?? "").toMatch(/(s[oó]lo|solamente|únicamente)\b/i);
	});

	test("documents that it only applies to public events", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/isPublic|evento[s]?\s+p[uú]blico[s]?/i);
	});

	test("documents that it is triggered by a button", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/bot[oó]n/i);
	});

	test("documents that generation requires premium", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/premium/i);
	});

	test("documents that it shares the same AI quota", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/cuota|aiQuota|l[ií]mites?\s+de\s+IA/i);
		expect(adr?.content ?? "").toMatch(/mism[ao]|compartid[ao]|0027/i);
	});

	test("documents HTML parsing with parse5", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/parse5/);
	});

	test("documents a 30-day TTL from the event end date", () => {
		const adr = findSuggestedInfoAdr();

		expect(adr).not.toBeNull();
		expect(adr?.content ?? "").toMatch(/TTL/i);
		expect(adr?.content ?? "").toMatch(/30\s*d[ií]as/i);
		expect(adr?.content ?? "").toMatch(/fin|endDate/i);
	});
});

describe("HU-855 backend.json Event schema", () => {
	test("declares optional boolean isPublic defaulting to false", () => {
		const event = readEventSchema();

		expect(event.properties["isPublic"]).toMatchObject({
			type: "boolean",
			default: false,
		});
		expect(event.required ?? []).not.toContain("isPublic");
	});
});
