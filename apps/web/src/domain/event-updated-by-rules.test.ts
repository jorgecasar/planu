import { describe, expect, test } from "vitest";
import backendJsonRaw from "../../../../docs/backend.json?raw";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

type EventPropertySchema = {
	type?: string | string[];
	description?: string;
};

type BackendSchema = {
	entities: {
		Event: {
			properties: Record<string, EventPropertySchema>;
			required?: string[];
		};
	};
};

function extractListFields(listBody: string): string[] {
	return [...listBody.matchAll(/['"]([^'"]+)['"]/g)]
		.map((match) => match[1])
		.filter((name): name is string => typeof name === "string");
}

function eventsMatchBlock(rules: string): string {
	const start = rules.indexOf("match /events/{eventId}");
	if (start === -1) return "";
	const nextMatch = rules.indexOf("match /eventInvites/", start);
	return nextMatch === -1 ? rules.slice(start) : rules.slice(start, nextMatch);
}

function functionBody(block: string, name: string): string {
	const start = block.indexOf(`function ${name}(`);
	if (start === -1) return "";
	const open = block.indexOf("{", start);
	if (open === -1) return "";
	let depth = 0;
	for (let i = open; i < block.length; i++) {
		if (block[i] === "{") depth++;
		else if (block[i] === "}") {
			depth--;
			if (depth === 0) return block.slice(open, i + 1);
		}
	}
	return "";
}

function allowStatement(
	block: string,
	operation: "create" | "update" | "read",
): string {
	const match = new RegExp(`allow\\s+${operation}\\s*:([\\s\\S]*?);`).exec(
		block,
	);
	return match?.[1] ?? "";
}

function checksUpdatedByMatchesWriter(snippet: string): boolean {
	return (
		/(?:d|request\.resource\.data)\.updatedBy\s*==\s*(?:uid\(\)|request\.auth\.uid)/.test(
			snippet,
		) ||
		/(?:uid\(\)|request\.auth\.uid)\s*==\s*(?:d|request\.resource\.data)\.updatedBy/.test(
			snippet,
		)
	);
}

function affectedKeysHasOnlyFields(body: string): string[] {
	const match =
		/diff\s*\(\s*resource\.data\s*\)\s*\.affectedKeys\s*\(\s*\)\s*\.hasOnly\s*\(\s*\[([\s\S]*?)\]/.exec(
			body,
		);
	return match?.[1] ? extractListFields(match[1]) : [];
}

function readEventSchema(): BackendSchema["entities"]["Event"] {
	const parsed = JSON.parse(backendJsonRaw) as BackendSchema;
	return parsed.entities.Event;
}

describe("firestore.rules events schema for updatedBy (HU-1356)", () => {
	test("includes updatedBy in events hasOnly and keeps a single allow per write operation", () => {
		const block = eventsMatchBlock(firestoreRulesRaw);
		const isValidBody = functionBody(block, "isValidEvent");
		const hasOnlyMatch = /hasOnly\s*\(\s*\[([\s\S]*?)\]\s*\)/.exec(isValidBody);
		const allowed = hasOnlyMatch?.[1] ? extractListFields(hasOnlyMatch[1]) : [];
		const createAllows = [...block.matchAll(/^\s*allow\s+create\s*:/gm)];
		const updateAllows = [...block.matchAll(/^\s*allow\s+update\s*:/gm)];

		expect(createAllows).toHaveLength(1);
		expect(updateAllows).toHaveLength(1);
		expect(allowed).toContain("updatedBy");
	});

	test("requires updatedBy to equal the writer's uid on create and update, not on read", () => {
		const block = eventsMatchBlock(firestoreRulesRaw);
		const isValidBody = functionBody(block, "isValidEvent");
		const createRule = allowStatement(block, "create");
		const updateRule = allowStatement(block, "update");
		const readRule = allowStatement(block, "read");

		const enforcedInValidator = checksUpdatedByMatchesWriter(isValidBody);
		const enforcedOnCreate =
			checksUpdatedByMatchesWriter(createRule) ||
			(enforcedInValidator && createRule.includes("isValidEvent()"));
		const enforcedOnUpdate =
			checksUpdatedByMatchesWriter(updateRule) ||
			(enforcedInValidator && updateRule.includes("isValidEvent()"));

		expect(enforcedOnCreate).toBe(true);
		expect(enforcedOnUpdate).toBe(true);
		expect(readRule).not.toContain("updatedBy");
	});

	test("allows updatedBy in acceptsInvite() and leavesTheEvent() affectedKeys", () => {
		const block = eventsMatchBlock(firestoreRulesRaw);
		const acceptFields = affectedKeysHasOnlyFields(
			functionBody(block, "acceptsInvite"),
		);
		const leaveFields = affectedKeysHasOnlyFields(
			functionBody(block, "leavesTheEvent"),
		);

		expect(acceptFields).toContain("updatedBy");
		expect(leaveFields).toContain("updatedBy");
	});
});

describe("docs/backend.json Event schema for updatedBy (HU-1356)", () => {
	test("declares updatedBy as a string property with a description", () => {
		const event = readEventSchema();
		const updatedBy = event.properties["updatedBy"];

		expect(updatedBy).toBeDefined();
		expect(updatedBy?.type).toBe("string");
		expect(updatedBy?.description?.trim().length ?? 0).toBeGreaterThan(0);
	});
});
