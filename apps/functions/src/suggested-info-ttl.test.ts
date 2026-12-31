import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// HU-1291: suggestedInfo must declare its expiresAt TTL in firestore.indexes.json
// with the same single-field index as the other expiring collections, and
// planu-despliegue must no longer ask a person to enable it manually via gcloud.
const root = join(import.meta.dirname, "..", "..", "..");

interface FieldIndex {
	order?: string;
	queryScope?: string;
}

interface FieldOverride {
	collectionGroup?: string;
	fieldPath?: string;
	ttl?: boolean;
	indexes?: FieldIndex[];
}

interface FirestoreIndexes {
	fieldOverrides?: FieldOverride[];
}

describe("firestore.indexes.json suggestedInfo TTL override", () => {
	const indexes = JSON.parse(
		readFileSync(join(root, "firestore.indexes.json"), "utf8"),
	) as FirestoreIndexes;

	it("enables TTL on suggestedInfo.expiresAt with the standard single-field index", () => {
		const override = indexes.fieldOverrides?.find(
			(entry) =>
				entry.collectionGroup === "suggestedInfo" &&
				entry.fieldPath === "expiresAt",
		);
		expect(override).toBeDefined();
		expect(override?.ttl).toBe(true);
		expect(override?.indexes).toEqual([
			{
				order: "ASCENDING",
				queryScope: "COLLECTION",
			},
		]);
	});
});

describe("planu-despliegue skill documentation for suggestedInfo TTL", () => {
	const skill = readFileSync(
		join(root, ".agents", "skills", "planu-despliegue", "SKILL.md"),
		"utf8",
	);

	it("does not instruct running gcloud manually to enable the suggestedInfo TTL", () => {
		expect(skill).not.toMatch(/gcloud\s+firestore\s+fields\s+ttls/i);
		expect(skill).not.toMatch(/no\s+viaja\s+con\s+el\s+despliegue/i);
	});

	it("documents suggestedInfo as declared in firestore.indexes.json", () => {
		expect(skill).toContain("suggestedInfo");
		expect(skill).toContain("firestore.indexes.json");
	});
});
