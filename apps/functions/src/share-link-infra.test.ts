import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// HU-981 / ADR 0036: share-link and rate-limit collections must expire via TTL
// on expiresAt and carry explicit client-deny match blocks in firestore.rules.
const root = join(import.meta.dirname, "..", "..", "..");

interface FieldOverride {
	collectionGroup?: string;
	fieldPath?: string;
	ttl?: boolean;
}

interface FirestoreIndexes {
	fieldOverrides?: FieldOverride[];
}

const stripRulesComments = (source: string): string =>
	source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/gm, "$1");

describe("firestore.indexes.json share-link TTL overrides", () => {
	const indexes = JSON.parse(
		readFileSync(join(root, "firestore.indexes.json"), "utf8"),
	) as FirestoreIndexes;

	it.each(["eventShareLinks", "rateLimits"])(
		"enables TTL on %s.expiresAt",
		(collectionGroup) => {
			const override = indexes.fieldOverrides?.find(
				(entry) =>
					entry.collectionGroup === collectionGroup &&
					entry.fieldPath === "expiresAt",
			);
			expect(override).toBeDefined();
			expect(override?.ttl).toBe(true);
		},
	);
});

describe("firestore.rules explicit share-link deny blocks", () => {
	const strippedRules = stripRulesComments(
		readFileSync(join(root, "firestore.rules"), "utf8"),
	);

	it.each([
		["eventShareLinks", "linkId"],
		["rateLimits", "limitId"],
	] as const)(
		"explicitly denies all client access to /%s/{%s}",
		(collection, wildcard) => {
			const pattern = new RegExp(
				`match\\s+\\/${collection}\\/\\{${wildcard}\\}\\s*\\{\\s*allow\\s+read\\s*,\\s*write\\s*:\\s*if\\s+false\\s*;\\s*\\}`,
			);
			expect(strippedRules).toMatch(pattern);
		},
	);
});
