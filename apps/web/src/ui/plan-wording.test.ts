import { expect, test } from "vitest";
import xliff from "../../xliff/es.xlf?raw";

const ALL_SOURCES = import.meta.glob<string>(
	["../**/*.ts", "!../**/*.test.ts", "!../generated/**"],
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);

/**
 * Explicit exclusions for HU-1170:
 * - Card #1275 (not merged yet): ui/auth, ui/notifications, ui/webmcp,
 *   ui/events/ai-*, ui/events/generated-events-review.ts
 * - Domain AI generation wording: domain/ai-*
 * - Legal pages (out of scope without legal review): ui/landing/legal.ts
 */
const EXCLUDED_PREFIXES = [
	"./auth/",
	"./notifications/",
	"./webmcp/",
	"./events/ai-",
	"../domain/ai-",
] as const;

const EXCLUDED_FILES = new Set<string>([
	"./events/generated-events-review.ts",
	"./landing/legal.ts",
]);

interface SourceMessage {
	file: string;
	raw: string;
	visibleEnglish: string;
	excluded: boolean;
}

interface XliffUnit {
	id: string;
	normalizedSource: string;
	visibleSource: string;
	target: string | null;
}

function isExcluded(file: string): boolean {
	return (
		EXCLUDED_FILES.has(file) ||
		EXCLUDED_PREFIXES.some((prefix) => file.startsWith(prefix))
	);
}

function decodeXml(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function extractMessages(): SourceMessage[] {
	const messages: SourceMessage[] = [];
	for (const [file, code] of Object.entries(ALL_SOURCES)) {
		const excluded = isExcluded(file);
		for (const match of code.matchAll(
			/\bmsg\(\s*(?:str`([^`]*)`|"((?:[^"\\]|\\.)*)")/g,
		)) {
			const raw =
				match[1] !== undefined
					? match[1]
					: (JSON.parse(`"${match[2]}"`) as string);
			messages.push({
				file,
				raw,
				visibleEnglish: raw.replace(/\$\{[^}]*\}/g, ""),
				excluded,
			});
		}
	}
	return messages;
}

function parseXliffUnits(): XliffUnit[] {
	const units: XliffUnit[] = [];
	for (const match of xliff.matchAll(
		/<trans-unit id="([^"]+)">([\s\S]*?)<\/trans-unit>/g,
	)) {
		const id = match[1] ?? "";
		const body = match[2] ?? "";
		const source = /<source>([\s\S]*?)<\/source>/.exec(body)?.[1] ?? "";
		const target = /<target>([\s\S]*?)<\/target>/.exec(body)?.[1] ?? null;
		const normalizedSource = decodeXml(
			source.replace(/<x [^>]*equiv-text="([^"]*)"\/>/g, "$1"),
		);
		const visibleSource = decodeXml(source.replace(/<x [^>]*\/>/g, ""));
		units.push({ id, normalizedSource, visibleSource, target });
	}
	return units;
}

test("visible msg() sources outside #1275, domain AI and legal pages do not say 'event' in English", () => {
	const messages = extractMessages().filter(({ excluded }) => !excluded);
	expect(messages.length).toBeGreaterThan(300);
	expect(messages.some(({ file }) => file.startsWith("./settings/"))).toBe(
		true,
	);
	expect(messages.some(({ file }) => file.startsWith("./profile/"))).toBe(true);
	expect(messages.some(({ file }) => file === "./landing/landing.ts")).toBe(
		true,
	);
	expect(messages.some(({ file }) => file === "./new-plan-link.ts")).toBe(true);
	expect(messages.some(({ file }) => file === "./offline-notice.ts")).toBe(
		true,
	);
	expect(
		messages.some(({ file }) => file === "./document-description.ts"),
	).toBe(true);

	const offenders = messages
		.filter(({ visibleEnglish }) => /\bevents?\b/i.test(visibleEnglish))
		.map(({ file, raw }) => `${file}: ${raw}`);

	expect(offenders).toEqual([]);
});

test("translations in es.xlf for non-excluded msg() sources do not say 'evento' and keep masculine agreement with 'plan'", () => {
	const messages = extractMessages().filter(({ excluded }) => !excluded);
	const unitsBySource = new Map(
		parseXliffUnits().map((unit) => [unit.normalizedSource, unit]),
	);
	expect(messages.length).toBeGreaterThan(300);

	const missing: string[] = [];
	const offenders: string[] = [];
	const agreementErrors: string[] = [];

	for (const { file, raw } of messages) {
		const unit = unitsBySource.get(raw);
		if (!unit?.target?.trim()) {
			missing.push(`${file}: ${raw}`);
			continue;
		}
		const visibleSpanish = decodeXml(unit.target.replace(/<x [^>]*\/>/g, ""));
		if (/\beventos?\b/i.test(visibleSpanish)) {
			offenders.push(`${file} (${unit.id}): ${visibleSpanish}`);
		}
		if (
			/\b(la|esta|una|ninguna|alguna)\s+plan\b|\b(las|estas|unas|algunas)\s+planes\b/i.test(
				visibleSpanish,
			)
		) {
			agreementErrors.push(`${file} (${unit.id}): ${visibleSpanish}`);
		}
	}

	expect(missing, "Run localize:extract and translate in xliff/es.xlf").toEqual(
		[],
	);
	expect(offenders).toEqual([]);
	expect(agreementErrors).toEqual([]);
});

test("es.xlf contains neither 'event' in source nor 'evento' in target outside the explicit exclusions", () => {
	const allMessages = extractMessages();
	const nonExcludedSources = new Set(
		allMessages.filter(({ excluded }) => !excluded).map(({ raw }) => raw),
	);
	const excludedOnlySources = new Set(
		allMessages
			.filter(({ excluded, raw }) => excluded && !nonExcludedSources.has(raw))
			.map(({ raw }) => raw),
	);

	const units = parseXliffUnits();
	expect(units.length).toBeGreaterThan(300);

	const sourceOffenders: string[] = [];
	const targetOffenders: string[] = [];

	for (const unit of units) {
		if (excludedOnlySources.has(unit.normalizedSource)) continue;
		if (/\bevents?\b/i.test(unit.visibleSource)) {
			sourceOffenders.push(`${unit.id}: ${unit.visibleSource}`);
		}
		if (unit.target) {
			const visibleSpanish = decodeXml(unit.target.replace(/<x [^>]*\/>/g, ""));
			if (/\beventos?\b/i.test(visibleSpanish)) {
				targetOffenders.push(`${unit.id}: ${visibleSpanish}`);
			}
		}
	}

	expect(sourceOffenders).toEqual([]);
	expect(targetOffenders).toEqual([]);
});
