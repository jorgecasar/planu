import { describe, expect, test } from "vitest";
import backendJsonRaw from "../../../../docs/backend.json?raw";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

const PLAN_FIELDS = ["kind", "plannedAt", "plannedDurationMin"] as const;

type EventPropertySchema = {
	type?: string | string[];
	enum?: unknown[];
	format?: string;
	minimum?: number;
	maximum?: number;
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

describe("firestore.rules events schema for plan fields (HU-921)", () => {
	test("includes kind, plannedAt and plannedDurationMin in events hasOnly", () => {
		const allowed = eventsHasOnlyFields(firestoreRulesRaw);

		expect(allowed.length).toBeGreaterThan(0);
		for (const field of PLAN_FIELDS) {
			expect(allowed).toContain(field);
		}
	});

	test("never includes kind, plannedAt or plannedDurationMin in any hasAll list", () => {
		const requiredLists = allHasAllLists(firestoreRulesRaw);

		expect(requiredLists.length).toBeGreaterThan(0);
		for (const required of requiredLists) {
			for (const field of PLAN_FIELDS) {
				expect(required).not.toContain(field);
			}
		}
	});
});

describe("docs/backend.json Event schema for plan fields (HU-921)", () => {
	test("declares kind as an optional multiDay/window string enum", () => {
		const event = readEventSchema();
		const kind = event.properties["kind"];

		expect(kind).toBeDefined();
		expect(kind?.type).toBe("string");
		expect(kind?.enum ? [...kind.enum].sort() : []).toEqual([
			"multiDay",
			"window",
		]);
		expect(kind?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain("kind");
	});

	test("declares plannedAt as an optional nullable date-time field", () => {
		const event = readEventSchema();
		const plannedAt = event.properties["plannedAt"];
		const types = Array.isArray(plannedAt?.type)
			? [...plannedAt.type].sort()
			: [plannedAt?.type];

		expect(plannedAt).toBeDefined();
		expect(types).toEqual(["null", "string"]);
		expect(plannedAt?.format).toBe("date-time");
		expect(plannedAt?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain("plannedAt");
	});

	test("declares plannedDurationMin as an optional integer between 15 and 1440", () => {
		const event = readEventSchema();
		const duration = event.properties["plannedDurationMin"];

		expect(duration).toBeDefined();
		expect(duration?.type).toBe("integer");
		expect(duration?.minimum).toBe(15);
		expect(duration?.maximum).toBe(1440);
		expect(duration?.description?.trim().length ?? 0).toBeGreaterThan(0);
		expect(event.required ?? []).not.toContain("plannedDurationMin");
	});
});
