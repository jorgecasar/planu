import { describe, expect, test } from "vitest";
import backendJsonRaw from "../../../../docs/backend.json?raw";
import firestoreRulesRaw from "../../../../firestore.rules?raw";

const ATTENDANCE_FIELDS = ["answer", "eventId", "updatedAt", "userId"] as const;
const ATOMIC_OPS = ["get", "list", "create", "update", "delete"] as const;

type AtomicOp = (typeof ATOMIC_OPS)[number];

type EntityPropertySchema = {
	type?: string | string[];
	enum?: unknown[];
	format?: string;
	description?: string;
};

type EntitySchema = {
	title?: string;
	description?: string;
	type?: string;
	properties?: Record<string, EntityPropertySchema>;
	required?: string[];
	additionalProperties?: boolean;
	$comment?: string;
};

type FirestoreStructureEntry = {
	path: string;
	definition?: {
		description?: string;
		entityName?: string;
		schema?: { $ref?: string };
	};
};

type BackendSchema = {
	entities: Record<string, EntitySchema>;
	firestore: {
		structure: FirestoreStructureEntry[];
	};
};

type MatchBlock = {
	param: string;
	body: string;
};

function stripLineComments(source: string): string {
	return source.replace(/\/\/[^\n]*/g, "");
}

function extractMatchBlock(
	rules: string,
	collection: string,
): MatchBlock | null {
	const cleaned = stripLineComments(rules);
	const headerPattern = new RegExp(
		`match\\s+/${collection}/\\{([a-zA-Z_][a-zA-Z0-9_]*)\\}\\s*\\{`,
	);
	const match = headerPattern.exec(cleaned);
	if (!match?.[1]) return null;

	const openBraceIndex = match.index + match[0].length - 1;
	let depth = 0;
	for (let i = openBraceIndex; i < cleaned.length; i += 1) {
		const ch = cleaned[i];
		if (ch === "{") depth += 1;
		else if (ch === "}") {
			depth -= 1;
			if (depth === 0) {
				return {
					param: match[1],
					body: cleaned.slice(openBraceIndex + 1, i),
				};
			}
		}
	}
	return null;
}

function expandAllowOps(rawOps: string): AtomicOp[] {
	const expanded: AtomicOp[] = [];
	for (const token of rawOps.split(",").map((op) => op.trim())) {
		if (token === "read") expanded.push("get", "list");
		else if (token === "write") expanded.push("create", "update", "delete");
		else if ((ATOMIC_OPS as readonly string[]).includes(token)) {
			expanded.push(token as AtomicOp);
		}
	}
	return expanded;
}

function extractAllowRules(body: string): Record<AtomicOp, string[]> {
	const rules: Record<AtomicOp, string[]> = {
		get: [],
		list: [],
		create: [],
		update: [],
		delete: [],
	};
	const pattern = /\ballow\s+([a-z,\s]+?)\s*:\s*if\s+([\s\S]*?);/g;
	for (const match of body.matchAll(pattern)) {
		const rawOps = match[1];
		const condition = match[2]?.trim();
		if (!rawOps || !condition) continue;
		for (const op of expandAllowOps(rawOps)) {
			rules[op].push(condition);
		}
	}
	return rules;
}

function extractStringLiterals(listBody: string): string[] {
	return [...listBody.matchAll(/['"]([^'"]+)['"]/g)]
		.map((match) => match[1])
		.filter((value): value is string => typeof value === "string");
}

function extractKeysList(body: string, method: "hasOnly" | "hasAll"): string[] {
	const inlineMatch = new RegExp(
		`\\.${method}\\s*\\(\\s*\\[([\\s\\S]*?)\\]\\s*\\)`,
	).exec(body);
	if (inlineMatch?.[1]) {
		return extractStringLiterals(inlineMatch[1]).sort();
	}

	const varMatch = new RegExp(
		`\\.${method}\\s*\\(\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\)`,
	).exec(body);
	if (varMatch?.[1]) {
		const declMatch = new RegExp(
			`\\blet\\s+${varMatch[1]}\\s*=\\s*\\[([\\s\\S]*?)\\]`,
		).exec(body);
		if (declMatch?.[1]) {
			return extractStringLiterals(declMatch[1]).sort();
		}
	}

	return [];
}

function extractAnswerEnum(body: string): string[] {
	const inMatch = /\.answer\s+in\s*\[([\s\S]*?)\]/.exec(body);
	if (inMatch?.[1]) {
		return extractStringLiterals(inMatch[1]).sort();
	}

	const eqMatches = [...body.matchAll(/\.answer\s*==\s*['"]([^'"]+)['"]/g)]
		.map((match) => match[1])
		.filter((value): value is string => typeof value === "string");
	return [...new Set(eqMatches)].sort();
}

function readBackendSchema(): BackendSchema {
	return JSON.parse(backendJsonRaw) as BackendSchema;
}

function findAttendanceStructure(): FirestoreStructureEntry | undefined {
	return readBackendSchema().firestore.structure.find((entry) =>
		entry.path.startsWith("/eventAttendance/"),
	);
}

describe("firestore.rules eventAttendance rules (HU-1321)", () => {
	test("declares a match /eventAttendance/{id} block and pins id to {eventId}_{uid}", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const normalized = block?.body.replace(/\s+/g, " ") ?? "";
		const idPattern = block
			? new RegExp(
					`(?:\\b${block.param}\\s*==\\s*[^;&|)]+?\\+\\s*['"]_['"]\\s*\\+\\s*[^;&|)]+|[^;&|)]+?\\+\\s*['"]_['"]\\s*\\+\\s*[^;&|)]+\\s*==\\s*\\b${block.param}\\b)`,
				)
			: null;

		expect(block).not.toBeNull();
		expect(idPattern?.test(normalized)).toBe(true);
	});

	test("declares a single allow rule for each operation (get, list, create, update, delete)", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const allows = block ? extractAllowRules(block.body) : null;

		expect(block).not.toBeNull();
		for (const op of ATOMIC_OPS) {
			expect(allows?.[op].length).toBe(1);
		}
	});

	test("allows members to read and list answers for an event while denying non-members", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const allows = block ? extractAllowRules(block.body) : null;
		const getCond = allows?.get[0] ?? "";
		const listCond = allows?.list[0] ?? "";

		expect(block).not.toBeNull();
		expect(getCond.length).toBeGreaterThan(0);
		expect(getCond).not.toBe("true");
		expect(getCond).not.toBe("false");
		expect(listCond.length).toBeGreaterThan(0);
		expect(listCond).not.toBe("true");
		expect(listCond).not.toBe("false");
		expect(block?.body).toMatch(/request\.auth\s*!=\s*null/);
		expect(block?.body).toMatch(/\/events\/\$\(/);
		expect(block?.body).toMatch(/\.memberIds\b/);
	});

	test("allows a member to create, update and delete only their own answer", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const allows = block ? extractAllowRules(block.body) : null;
		const createCond = allows?.create[0] ?? "";
		const updateCond = allows?.update[0] ?? "";
		const deleteCond = allows?.delete[0] ?? "";

		expect(block).not.toBeNull();
		expect(createCond.length).toBeGreaterThan(0);
		expect(createCond).not.toBe("true");
		expect(createCond).not.toBe("false");
		expect(updateCond.length).toBeGreaterThan(0);
		expect(updateCond).not.toBe("true");
		expect(updateCond).not.toBe("false");
		expect(deleteCond.length).toBeGreaterThan(0);
		expect(deleteCond).not.toBe("true");
		expect(deleteCond).not.toBe("false");
		expect(block?.body).toMatch(
			/\.userId\s*==\s*(?:request\.auth\.uid|uid\(\))/,
		);
		expect(block?.body).toMatch(/\.memberIds\b/);
	});

	test("accepts only the four attendance fields (eventId, userId, answer, updatedAt)", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const hasOnly = block ? extractKeysList(block.body, "hasOnly") : [];
		const hasAll = block ? extractKeysList(block.body, "hasAll") : [];

		expect(block).not.toBeNull();
		expect(hasOnly).toEqual([...ATTENDANCE_FIELDS, "guests"].sort());
		expect(hasAll).toEqual([...ATTENDANCE_FIELDS]);
	});

	test("restricts answer to yes or no and validates updatedAt", () => {
		const block = extractMatchBlock(firestoreRulesRaw, "eventAttendance");
		const answerValues = block ? extractAnswerEnum(block.body) : [];

		expect(block).not.toBeNull();
		expect(answerValues).toEqual(["no", "yes"]);
		expect(block?.body).toMatch(
			/\.updatedAt\s*(?:==\s*request\.time|is\s+timestamp)/,
		);
	});
});

describe("docs/backend.json eventAttendance schema (HU-1321)", () => {
	test("registers /eventAttendance in firestore.structure with {eventId}_{uid} id", () => {
		const schema = readBackendSchema();
		const entry = findAttendanceStructure();
		const entityName = entry?.definition?.entityName;
		const entity = entityName ? schema.entities[entityName] : undefined;
		const idDocs = [
			entry?.path ?? "",
			entry?.definition?.description ?? "",
			entity?.$comment ?? "",
			entity?.description ?? "",
		].join(" ");

		expect(entry).toBeDefined();
		expect(entry?.definition?.description?.trim().length ?? 0).toBeGreaterThan(
			0,
		);
		expect(entityName?.trim().length ?? 0).toBeGreaterThan(0);
		expect(entry?.definition?.schema?.$ref).toBe(`#/entities/${entityName}`);
		expect(idDocs).toContain("{eventId}_{uid}");
	});

	test("declares only eventId, userId, answer (yes|no) and updatedAt on the entity", () => {
		const schema = readBackendSchema();
		const entry = findAttendanceStructure();
		const entityName = entry?.definition?.entityName;
		const entity = entityName ? schema.entities[entityName] : undefined;
		const properties = entity?.properties ?? {};
		const answerEnum = entity?.properties?.["answer"]?.enum;

		expect(entity).toBeDefined();
		expect(entity?.additionalProperties).toBe(false);
		expect(Object.keys(properties).sort()).toEqual(
			[...ATTENDANCE_FIELDS, "guests"].sort(),
		);
		expect(properties["guests"]?.type).toBe("integer");
		expect([...(entity?.required ?? [])].sort()).toEqual([
			...ATTENDANCE_FIELDS,
		]);
		expect(properties["eventId"]?.type).toBe("string");
		expect(properties["userId"]?.type).toBe("string");
		expect(properties["answer"]?.type).toBe("string");
		expect(answerEnum ? [...answerEnum].sort() : []).toEqual(["no", "yes"]);
		expect(properties["updatedAt"]?.type).toBe("string");
		expect(properties["updatedAt"]?.format).toBe("date-time");
	});
});
