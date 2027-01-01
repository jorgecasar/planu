import { describe, expect, test } from "vitest";
import backendJsonRaw from "../../../../docs/backend.json?raw";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

const TIME_ZONE_FIELD = "timeZone";

type EventPropertySchema = {
	type?: string | string[];
	format?: string;
	minLength?: number;
	maxLength?: number;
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

describe("firestore.rules events schema for timeZone (HU-1325)", () => {
	test("includes timeZone in events hasOnly and never in any hasAll list", () => {
		const allowed = eventsHasOnlyFields(firestoreRulesRaw);
		const requiredLists = allHasAllLists(firestoreRulesRaw);

		expect(allowed).toContain(TIME_ZONE_FIELD);
		expect(requiredLists.length).toBeGreaterThan(0);
		for (const required of requiredLists) {
			expect(required).not.toContain(TIME_ZONE_FIELD);
		}
	});

	test("admits timeZone only as a short string (bounded length)", () => {
		const start = firestoreRulesRaw.indexOf("function isValidEvent(");
		const body = start === -1 ? "" : firestoreRulesRaw.slice(start);

		expect(body).toMatch(/!?\('timeZone' in d\)|'timeZone' in d/);
		expect(body).toMatch(/d\.timeZone\s+is\s+string/);
		expect(body).toMatch(/d\.timeZone\.size\(\)\s*>\s*0/);
		expect(body).toMatch(/d\.timeZone\.size\(\)\s*<=\s*\d+/);

		const bound = body.match(/d\.timeZone\.size\(\)\s*<=\s*(\d+)/)?.[1];
		expect(Number(bound)).toBeGreaterThan(0);
		expect(Number(bound)).toBeLessThanOrEqual(64);
	});
});

describe("docs/backend.json Event schema for timeZone (HU-1325)", () => {
	test("declares timeZone as an optional short string", () => {
		const event = readEventSchema();
		const timeZone = event.properties[TIME_ZONE_FIELD];

		expect(timeZone).toBeDefined();
		expect(timeZone?.type).toBe("string");
		expect(timeZone?.minLength ?? 1).toBeGreaterThan(0);
		expect(timeZone?.maxLength).toBeDefined();
		expect(timeZone?.maxLength ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
			64,
		);
		expect(timeZone?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain(TIME_ZONE_FIELD);
	});
});
