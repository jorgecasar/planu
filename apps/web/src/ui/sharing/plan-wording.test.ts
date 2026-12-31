import { expect, test } from "vitest";
import xliff from "../../../xliff/es.xlf?raw";

const SHARING_SOURCES = import.meta.glob<string>(["./*.ts", "!./*.test.ts"], {
	query: "?raw",
	import: "default",
	eager: true,
});

interface SharingMessage {
	file: string;
	raw: string;
	visibleEnglish: string;
}

interface XliffUnit {
	id: string;
	source: string;
	target: string | null;
}

function decodeXml(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function extractSharingMessages(): SharingMessage[] {
	const messages: SharingMessage[] = [];
	for (const [file, code] of Object.entries(SHARING_SOURCES)) {
		for (const match of code.matchAll(
			/msg\(\s*(?:str`([^`]*)`|"((?:[^"\\]|\\.)*)")/g,
		)) {
			const raw =
				match[1] !== undefined
					? match[1]
					: (JSON.parse(`"${match[2]}"`) as string);
			messages.push({
				file,
				raw,
				visibleEnglish: raw.replace(/\$\{[^}]*\}/g, ""),
			});
		}
	}
	return messages;
}

function parseXliffUnits(): Map<string, XliffUnit> {
	const bySource = new Map<string, XliffUnit>();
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
		bySource.set(normalizedSource, { id, source, target });
	}
	return bySource;
}

test("ui/sharing messages do not say 'event' in English", () => {
	const messages = extractSharingMessages();
	expect(messages.length).toBeGreaterThan(20);

	const offenders = messages
		.filter(({ visibleEnglish }) => /\bevents?\b/i.test(visibleEnglish))
		.map(({ file, raw }) => `${file}: ${raw}`);

	expect(offenders).toEqual([]);
});

test("ui/sharing translations in es.xlf do not say 'evento' and keep masculine agreement with 'plan'", () => {
	const messages = extractSharingMessages();
	const units = parseXliffUnits();
	expect(messages.length).toBeGreaterThan(20);

	const missing: string[] = [];
	const offenders: string[] = [];
	const agreementErrors: string[] = [];

	for (const { file, raw } of messages) {
		const unit = units.get(raw);
		if (!unit?.target?.trim()) {
			missing.push(`${file}: ${raw}`);
			continue;
		}
		const visibleSpanish = decodeXml(unit.target.replace(/<x [^>]*\/>/g, ""));
		if (/\beventos?\b/i.test(visibleSpanish)) {
			offenders.push(`${file} (${unit.id}): ${visibleSpanish}`);
		}
		if (/\b(la|esta|una)\s+plan\b/i.test(visibleSpanish)) {
			agreementErrors.push(`${file} (${unit.id}): ${visibleSpanish}`);
		}
	}

	expect(missing, "Run localize:extract and translate in xliff/es.xlf").toEqual(
		[],
	);
	expect(offenders).toEqual([]);
	expect(agreementErrors).toEqual([]);
});
