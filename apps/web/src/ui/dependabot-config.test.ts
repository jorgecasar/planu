import { describe, expect, test } from "vitest";
import dependabotYml from "../../../../.github/dependabot.yml?raw";

type YamlObject = { [key: string]: YamlValue };
type YamlValue = string | number | boolean | null | YamlValue[] | YamlObject;

interface YamlLine {
	readonly indent: number;
	readonly text: string;
}

function isQuote(ch: string | undefined): ch is '"' | "'" {
	return ch === '"' || ch === "'";
}

function nextQuote(
	current: '"' | "'" | null,
	ch: string | undefined,
	prev: string | undefined,
): '"' | "'" | null {
	if (current) {
		return ch === current && prev !== "\\" ? null : current;
	}
	return isQuote(ch) ? ch : null;
}

/** Strips YAML comments outside single- or double-quoted strings. */
function stripComment(line: string): string {
	let quote: '"' | "'" | null = null;
	for (let i = 0; i < line.length; i += 1) {
		const ch = line[i];
		const prev = line[i - 1];
		if (!quote && ch === "#" && (i === 0 || prev === " " || prev === "\t")) {
			return line.slice(0, i);
		}
		quote = nextQuote(quote, ch, prev);
	}
	return line;
}

/** Splits a comma-separated YAML flow collection respecting quoted strings. */
function splitFlowItems(content: string): string[] {
	const items: string[] = [];
	let quote: '"' | "'" | null = null;
	let start = 0;
	for (let i = 0; i < content.length; i += 1) {
		const ch = content[i];
		if (!quote && ch === ",") {
			items.push(content.slice(start, i).trim());
			start = i + 1;
			continue;
		}
		quote = nextQuote(quote, ch, content[i - 1]);
	}
	const tail = content.slice(start).trim();
	if (tail.length > 0) {
		items.push(tail);
	}
	return items;
}

function unquote(value: string): string {
	const first = value[0];
	if (value.length >= 2 && isQuote(first) && value.endsWith(first)) {
		return value.slice(1, -1);
	}
	return value;
}

/** Splits a `key: value` mapping line outside quoted strings. */
function splitKeyValue(text: string): [string, string] | null {
	let quote: '"' | "'" | null = null;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (
			!quote &&
			ch === ":" &&
			(i + 1 === text.length || text[i + 1] === " ")
		) {
			const key = unquote(text.slice(0, i).trim());
			const value = text.slice(i + 1).trim();
			return [key, value];
		}
		quote = nextQuote(quote, ch, text[i - 1]);
	}
	return null;
}

function parseFlowMapping(inner: string): YamlObject {
	const obj: YamlObject = {};
	if (inner === "") {
		return obj;
	}
	for (const pair of splitFlowItems(inner)) {
		const kv = splitKeyValue(pair);
		if (!kv) {
			throw new Error(`Invalid flow mapping entry: ${pair}`);
		}
		obj[kv[0]] = parseScalar(kv[1]);
	}
	return obj;
}

function parseScalar(raw: string): YamlValue {
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed === "null" || trimmed === "~") {
		return null;
	}
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		const inner = trimmed.slice(1, -1).trim();
		return inner === "" ? [] : splitFlowItems(inner).map(parseScalar);
	}
	if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
		return parseFlowMapping(trimmed.slice(1, -1).trim());
	}
	const first = trimmed[0];
	if (trimmed.length >= 2 && isQuote(first) && trimmed.endsWith(first)) {
		return trimmed.slice(1, -1);
	}
	if (/^-?\d+$/.test(trimmed)) {
		return Number(trimmed);
	}
	if (trimmed === "true") {
		return true;
	}
	if (trimmed === "false") {
		return false;
	}
	return trimmed;
}

function isSequenceItem(text: string): boolean {
	return text === "-" || text.startsWith("- ");
}

function parseMappingEntry(
	lines: readonly YamlLine[],
	key: string,
	rawValue: string,
	ownerIndent: number,
	nextIndex: number,
	target: YamlObject,
): number {
	if (rawValue !== "") {
		target[key] = parseScalar(rawValue);
		return nextIndex;
	}
	const next = lines[nextIndex];
	const isChildBlock =
		next !== undefined &&
		(next.indent > ownerIndent ||
			(next.indent === ownerIndent && isSequenceItem(next.text)));
	if (!isChildBlock) {
		target[key] = null;
		return nextIndex;
	}
	const [child, afterChild] = parseBlock(lines, nextIndex);
	target[key] = child;
	return afterChild;
}

function readMappingEntries(
	lines: readonly YamlLine[],
	start: number,
	mapIndent: number,
	target: YamlObject,
): number {
	let i = start;
	while (i < lines.length) {
		const line = lines[i];
		if (!line || line.indent !== mapIndent || isSequenceItem(line.text)) {
			break;
		}
		const kv = splitKeyValue(line.text);
		if (!kv) {
			throw new Error(`Invalid YAML mapping line: ${line.text}`);
		}
		i = parseMappingEntry(lines, kv[0], kv[1], mapIndent, i + 1, target);
	}
	return i;
}

function parseSequenceItem(
	lines: readonly YamlLine[],
	index: number,
	seqIndent: number,
): [YamlValue, number] {
	const line = lines[index];
	if (!line) {
		throw new Error("Unexpected end of YAML sequence");
	}
	const afterDash = line.text.slice(1);
	const leadingSpaces = afterDash.length - afterDash.trimStart().length;
	const rest = afterDash.trim();
	const nextIndex = index + 1;
	if (rest === "") {
		const next = lines[nextIndex];
		return next && next.indent > seqIndent
			? parseBlock(lines, nextIndex)
			: [null, nextIndex];
	}
	const kv = splitKeyValue(rest);
	if (!kv) {
		return [parseScalar(rest), nextIndex];
	}
	const entryIndent = seqIndent + 1 + leadingSpaces;
	const entry: YamlObject = {};
	const afterFirst = parseMappingEntry(
		lines,
		kv[0],
		kv[1],
		entryIndent,
		nextIndex,
		entry,
	);
	const afterSiblings = readMappingEntries(
		lines,
		afterFirst,
		entryIndent,
		entry,
	);
	return [entry, afterSiblings];
}

function parseSequence(
	lines: readonly YamlLine[],
	start: number,
	seqIndent: number,
): [YamlValue[], number] {
	const items: YamlValue[] = [];
	let i = start;
	while (i < lines.length) {
		const line = lines[i];
		if (!line || line.indent !== seqIndent || !isSequenceItem(line.text)) {
			break;
		}
		const [item, nextIndex] = parseSequenceItem(lines, i, seqIndent);
		items.push(item);
		i = nextIndex;
	}
	return [items, i];
}

function parseBlock(
	lines: readonly YamlLine[],
	start: number,
): [YamlValue, number] {
	const first = lines[start];
	if (!first) {
		throw new Error("Unexpected end of YAML document");
	}
	if (isSequenceItem(first.text)) {
		return parseSequence(lines, start, first.indent);
	}
	const obj: YamlObject = {};
	const end = readMappingEntries(lines, start, first.indent, obj);
	return [obj, end];
}

/** Parses the YAML subset used by `.github/dependabot.yml`. */
function parseYaml(source: string): YamlObject {
	const lines: YamlLine[] = [];
	for (const rawLine of source.split(/\r?\n/)) {
		const withoutComment = stripComment(rawLine);
		const text = withoutComment.trim();
		if (text === "") {
			continue;
		}
		const indent = withoutComment.length - withoutComment.trimStart().length;
		lines.push({ indent, text });
	}
	const [parsed, end] = parseBlock(lines, 0);
	if (end !== lines.length) {
		throw new Error(`Unparsed YAML starting at: ${lines[end]?.text ?? ""}`);
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("Expected dependabot.yml root to be a YAML mapping");
	}
	return parsed;
}

function isYamlObject(value: YamlValue | undefined): value is YamlObject {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getUpdates(config: YamlObject): YamlObject[] {
	const updates = config["updates"];
	if (!Array.isArray(updates) || !updates.every(isYamlObject)) {
		throw new Error("Expected dependabot.yml updates to be a list of mappings");
	}
	return updates;
}

const EXPECTED_DEPENDABOT_CONFIG: YamlObject = {
	version: 2,
	updates: [
		{
			"package-ecosystem": "npm",
			directory: "/",
			schedule: { interval: "weekly" },
			cooldown: { "default-days": 7 },
			"open-pull-requests-limit": 5,
			groups: {
				"npm-minor-patch": {
					patterns: ["*"],
					"update-types": ["minor", "patch"],
				},
			},
		},
		{
			"package-ecosystem": "github-actions",
			directory: "/",
			schedule: { interval: "weekly" },
			cooldown: { "default-days": 7 },
			"open-pull-requests-limit": 1,
			ignore: [
				{ "dependency-name": "actions/checkout" },
				{ "dependency-name": "actions/setup-node" },
			],
			groups: {
				"actions-all": {
					patterns: ["*"],
				},
			},
		},
	],
};

describe(".github/dependabot.yml", () => {
	test("configures a 7-day default cooldown for every ecosystem", () => {
		const config = parseYaml(dependabotYml);
		const updates = getUpdates(config);

		expect(updates.length).toBeGreaterThan(0);
		expect(
			updates.map((entry) => ({
				ecosystem: entry["package-ecosystem"],
				cooldown: entry["cooldown"],
			})),
		).toEqual(
			updates.map((entry) => ({
				ecosystem: entry["package-ecosystem"],
				cooldown: { "default-days": 7 },
			})),
		);
	});

	test("keeps the rest of the Dependabot configuration unchanged", () => {
		const config = parseYaml(dependabotYml);

		expect(config).toEqual(EXPECTED_DEPENDABOT_CONFIG);
	});
});
