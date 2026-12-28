import { describe, expect, test } from "vitest";
import backendJsonRaw from "../../../../docs/backend.json?raw";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

const HOURS_FIELDS = ["shifts", "closedDays"] as const;

type EventPropertySchema = {
	type?: string | string[];
	enum?: unknown[];
	format?: string;
	minimum?: number;
	maximum?: number;
	maxItems?: number;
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

function eventsHasOnlyFields(rules: string): string[] {
	const start = rules.indexOf("function isValidEvent(");
	if (start === -1) return [];
	const body = rules.slice(start);
	const match = /hasOnly\s*\(\s*\[([\s\S]*?)\]\s*\)/.exec(body);
	return match?.[1] ? extractListFields(match[1]) : [];
}

function allHasAllLists(rules: string): string[][] {
	return [...rules.matchAll(/hasAll\s*\(\s*\[([\s\S]*?)\]\s*\)/g)].map(
		(match) => (match[1] ? extractListFields(match[1]) : []),
	);
}

function readEventSchema(): BackendSchema["entities"]["Event"] {
	const parsed = JSON.parse(backendJsonRaw) as BackendSchema;
	return parsed.entities.Event;
}

describe("firestore.rules events schema for opening hours (HU-1041)", () => {
	test("includes shifts and closedDays in events hasOnly", () => {
		const allowed = eventsHasOnlyFields(firestoreRulesRaw);

		expect(allowed.length).toBeGreaterThan(0);
		for (const field of HOURS_FIELDS) {
			expect(allowed).toContain(field);
		}
	});

	test("never includes shifts or closedDays in any hasAll list", () => {
		const requiredLists = allHasAllLists(firestoreRulesRaw);

		expect(requiredLists.length).toBeGreaterThan(0);
		for (const required of requiredLists) {
			for (const field of HOURS_FIELDS) {
				expect(required).not.toContain(field);
			}
		}
	});
});

describe("docs/backend.json Event schema for opening hours (HU-1041)", () => {
	test("declares shifts as an optional bounded array", () => {
		const event = readEventSchema();
		const shifts = event.properties["shifts"];

		expect(shifts).toBeDefined();
		expect(shifts?.type).toBe("array");
		expect(typeof shifts?.maxItems).toBe("number");
		expect(shifts?.maxItems).toBeGreaterThan(0);
		expect(shifts?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain("shifts");
	});

	test("declares closedDays as an optional bounded array", () => {
		const event = readEventSchema();
		const closedDays = event.properties["closedDays"];

		expect(closedDays).toBeDefined();
		expect(closedDays?.type).toBe("array");
		expect(typeof closedDays?.maxItems).toBe("number");
		expect(closedDays?.maxItems).toBeGreaterThan(0);
		expect(closedDays?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain("closedDays");
	});
});
