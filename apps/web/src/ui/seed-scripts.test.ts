import { describe, expect, it } from "vitest";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

const MODULE = "../../../../scripts/seed-writes.js";

type FirestoreValue =
	| { stringValue: string }
	| { timestampValue: string }
	| { nullValue: null }
	| { booleanValue: boolean }
	| { arrayValue: { values: FirestoreValue[] } }
	| { mapValue: { fields: Record<string, FirestoreValue> } };

type EventFields = Record<string, FirestoreValue>;

type SeedWritesModule = {
	buildSeedEventFields: (
		uid: string,
		data: {
			title: string;
			description: string;
			location: string;
			imageUrl: string;
			tags: string[];
			allDay: boolean;
			startDate: string | null;
			endDate: string | null;
			createdAt: string;
		},
	) => EventFields;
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

function eventCreationRequirements(rules: string) {
	const block = eventsMatchBlock(rules);
	const isValidBody = functionBody(block, "isValidEvent");
	const hasOnlyMatch = /hasOnly\s*\(\s*\[([\s\S]*?)\]\s*\)/.exec(isValidBody);
	const hasAllMatch = /hasAll\s*\(\s*\[([\s\S]*?)\]\s*\)/.exec(isValidBody);
	const createRule = allowStatement(block, "create");
	const updateRule = allowStatement(block, "update");
	const enforcedInValidator = checksUpdatedByMatchesWriter(isValidBody);
	const updatedByOnCreate =
		checksUpdatedByMatchesWriter(createRule) ||
		(enforcedInValidator && createRule.includes("isValidEvent()"));
	const updatedByOnUpdate =
		checksUpdatedByMatchesWriter(updateRule) ||
		(enforcedInValidator && updateRule.includes("isValidEvent()"));
	return {
		allowed: hasOnlyMatch?.[1] ? extractListFields(hasOnlyMatch[1]) : [],
		required: hasAllMatch?.[1] ? extractListFields(hasAllMatch[1]) : [],
		updatedByOnCreate,
		updatedByOnUpdate,
	};
}

const UID = "MARKER_UID_HU1373";

const emulatorEvent = {
	title: "Zumba en el parque",
	description: "Sembrado para probar el orden y la agrupación.",
	location: "Retiro",
	imageUrl: "",
	tags: ["deporte"],
	allDay: false,
	startDate: "2026-06-10T18:00:00.000Z",
	endDate: "2026-06-10T19:00:00.000Z",
	createdAt: "2026-06-01T10:00:00.000Z",
};

const landingEvent = {
	title: "MARKER_TITLE_HU1373",
	description: "MARKER_DESC_HU1373",
	location: "MARKER_LOCATION_HU1373",
	imageUrl: "https://firebasestorage.googleapis.com/v0/b/demo/o/cover.jpg",
	tags: ["idea", "viaje"],
	allDay: false,
	startDate: "2026-06-12T10:00:00.000Z",
	endDate: "2026-06-12T12:00:00.000Z",
	createdAt: "2026-06-01T10:00:00.000Z",
};

const noDateEvent = {
	title: "Idea de regalo para Marta",
	description: "Sembrado para probar el orden y la agrupación.",
	location: "",
	imageUrl: "",
	tags: ["idea"],
	allDay: true,
	startDate: null,
	endDate: null,
	createdAt: "2026-05-01T10:00:00.000Z",
};

describe("seed event data satisfies event creation rules (HU-1373)", () => {
	it("exports a pure builder for seeded event fields", async () => {
		const mod = (await import(
			/* @vite-ignore */ MODULE
		)) as Partial<SeedWritesModule>;
		expect(typeof mod.buildSeedEventFields).toBe("function");
	});

	it("builds fields that satisfy the creation rules derived from firestore.rules", async () => {
		const mod = (await import(
			/* @vite-ignore */ MODULE
		)) as Partial<SeedWritesModule>;
		expect(typeof mod.buildSeedEventFields).toBe("function");
		const buildSeedEventFields =
			mod.buildSeedEventFields as SeedWritesModule["buildSeedEventFields"];
		const req = eventCreationRequirements(firestoreRulesRaw);
		const fields = buildSeedEventFields(UID, emulatorEvent);

		for (const key of req.required) {
			expect(Object.hasOwn(fields, key)).toBe(true);
		}
		for (const key of Object.keys(fields)) {
			expect(req.allowed).toContain(key);
		}
		expect(fields["userId"]).toEqual({ stringValue: UID });
		expect(fields["memberIds"]).toEqual({
			arrayValue: { values: [{ stringValue: UID }] },
		});
		expect(fields["roles"]).toEqual({ mapValue: { fields: {} } });

		// Rules require updatedBy to match the writer on create.
		expect(req.updatedByOnCreate).toBe(true);
		expect(fields["updatedBy"]).toEqual({ stringValue: UID });
	});

	it("builds landing-seed fields the same way (covers scripts/seed-landing.js data)", async () => {
		const mod = (await import(
			/* @vite-ignore */ MODULE
		)) as Partial<SeedWritesModule>;
		expect(typeof mod.buildSeedEventFields).toBe("function");
		const buildSeedEventFields =
			mod.buildSeedEventFields as SeedWritesModule["buildSeedEventFields"];
		const req = eventCreationRequirements(firestoreRulesRaw);
		const fields = buildSeedEventFields(UID, landingEvent);

		for (const key of req.required) {
			expect(Object.hasOwn(fields, key)).toBe(true);
		}
		for (const key of Object.keys(fields)) {
			expect(req.allowed).toContain(key);
		}
		expect(req.updatedByOnCreate).toBe(true);
		expect(fields["updatedBy"]).toEqual({ stringValue: UID });
	});

	it("builds undated seed fields that still satisfy creation rules", async () => {
		const mod = (await import(
			/* @vite-ignore */ MODULE
		)) as Partial<SeedWritesModule>;
		expect(typeof mod.buildSeedEventFields).toBe("function");
		const buildSeedEventFields =
			mod.buildSeedEventFields as SeedWritesModule["buildSeedEventFields"];
		const req = eventCreationRequirements(firestoreRulesRaw);
		const fields = buildSeedEventFields(UID, noDateEvent);

		for (const key of Object.keys(fields)) {
			expect(req.allowed).toContain(key);
		}
		expect(fields["updatedBy"]).toEqual({ stringValue: UID });
		expect(fields["startDate"]).toEqual({ nullValue: null });
		expect(fields["endDate"]).toEqual({ nullValue: null });
	});
});
