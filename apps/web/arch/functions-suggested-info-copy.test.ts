import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { MAX_URL_LENGTH } from "../src/domain/linkify.js";
import {
	type SuggestedInfo,
	suggestedInfoExpiresAt as sourceExpiresAt,
	infoUrlKey as sourceInfoUrlKey,
	MAX_SUGGESTED_LINKS as sourceMaxLinks,
	MAX_SUGGESTED_SOURCES as sourceMaxSources,
	normalizeInfoUrl as sourceNormalizeInfoUrl,
	parseSuggestedInfo as sourceParseSuggestedInfo,
	SUGGESTED_INFO_TTL_DAYS as sourceTtlDays,
} from "../src/domain/suggested-info.js";

/**
 * `apps/functions/src/suggested-info.ts` is a dependency-free copy of the
 * SuggestedInfo contract in `apps/web/src/domain/suggested-info.ts` (functions
 * cannot import the web app). This fails when outputs, rejections, or limits
 * drift apart (ADR 0035).
 */
interface FunctionsSuggestedInfoModule {
	SUGGESTED_INFO_TTL_DAYS: number;
	MAX_SUGGESTED_LINKS: number;
	MAX_SUGGESTED_SOURCES: number;
	normalizeInfoUrl(raw: string): string | null;
	infoUrlKey(raw: string): string | null | Promise<string | null>;
	suggestedInfoExpiresAt(from: Date): Date;
	parseSuggestedInfo(data: unknown): SuggestedInfo | null;
}

const FUNCTIONS_FILE_URL = new URL(
	"../../functions/src/suggested-info.ts",
	import.meta.url,
);
const FUNCTIONS_PKG_URL = new URL(
	"../../functions/package.json",
	import.meta.url,
);

const copy = (await import(
	FUNCTIONS_FILE_URL.href
)) as FunctionsSuggestedInfoModule;

const SAMPLE_HASH = "a".repeat(64);
const UPDATED_AT = new Date("2026-12-24T10:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-23T10:00:00.000Z");

const VALID_DOC: SuggestedInfo = {
	infoUrlKey: SAMPLE_HASH,
	infoUrl: "https://example.com/festival/2026",
	links: [{ label: "Tickets", url: "https://tickets.example/festival#vip" }],
	sources: [
		{ title: "Official page", url: "https://example.com/festival/2026" },
	],
	updatedAt: UPDATED_AT,
	expiresAt: EXPIRES_AT,
};

function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("functions copy of the SuggestedInfo contract", () => {
	test("shares the same TTL and collection limits", () => {
		expect(copy.SUGGESTED_INFO_TTL_DAYS).toBe(sourceTtlDays);
		expect(copy.MAX_SUGGESTED_LINKS).toBe(sourceMaxLinks);
		expect(copy.MAX_SUGGESTED_SOURCES).toBe(sourceMaxSources);
	});

	test("normalizes and rejects URLs identically to the web source", () => {
		const validCases = [
			"  HTTPS://Example.COM/Festival/Rock-2026  ",
			"https://example.com:443/event",
			"http://example.com:80/event",
			"https://example.com:8443/event",
			"https://example.com/festival/2026/#tickets",
			"https://example.com/festival/2026///",
			"https://example.com/",
			"https://example.com",
			"https://example.com/event?b=2&utm_source=social&a=1&fbclid=123&gclid=456&UTM_MEDIUM=post",
			"https://example.com/event?utm_campaign=launch",
			"https://example.com/event?a=1&B=2",
			"https://example.com/event?tag=second&tag=first",
			"https://example.com/event?b=2&&a=1&",
		];
		const rejectedCases = [
			"",
			"   ",
			"example.com/event",
			"javascript:alert(1)",
			"data:text/html,<p>hi</p>",
			"ftp://example.com/event",
			"mailto:ana@example.com",
			"tel:+34123456789",
			"https://example.com/with space",
			"https://alice@example.com/event",
			"https://alice:1234@example.com/event",
			"https://:1234@example.com/event",
			`https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
			`https://example.com/${"é".repeat(400)}${"a".repeat(1600)}`,
		];

		for (const raw of validCases) {
			const expected = sourceNormalizeInfoUrl(raw);
			expect(expected).not.toBeNull();
			expect(copy.normalizeInfoUrl(raw)).toBe(expected);
		}
		for (const raw of rejectedCases) {
			expect(sourceNormalizeInfoUrl(raw)).toBeNull();
			expect(copy.normalizeInfoUrl(raw)).toBeNull();
		}
	});

	test("computes identical SHA-256 keys and rejects invalid URLs identically", async () => {
		const inputs = [
			"  HTTPS://Example.COM:443/festival/2026/?b=2&utm_source=ig&a=1#info  ",
			"https://example.com/event?a=1&B=2",
			"https://example.com",
			"https://example.com/",
			"",
			"javascript:alert(1)",
			"ftp://example.com/event",
			"https://alice:1234@example.com/event",
		];

		for (const raw of inputs) {
			expect(await copy.infoUrlKey(raw)).toBe(await sourceInfoUrlKey(raw));
		}
	});

	test("computes the same 30-day expiry date without mutating input", () => {
		const dates = [
			new Date("2026-07-10T22:00:00.000Z"),
			new Date("2026-12-20T00:00:00.000Z"),
			new Date("2028-02-01T12:30:00.000Z"),
		];

		for (const date of dates) {
			const snapshot = date.getTime();
			expect(copy.suggestedInfoExpiresAt(date).getTime()).toBe(
				sourceExpiresAt(date).getTime(),
			);
			expect(date.getTime()).toBe(snapshot);
		}
	});

	test("parses valid documents and rejects invalid or personal-data documents identically", () => {
		const linksOverCap = Array.from({ length: sourceMaxLinks + 1 }, (_, i) => ({
			label: `Link ${i}`,
			url: `https://example.com/link/${i}`,
		}));
		const sourcesOverCap = Array.from(
			{ length: sourceMaxSources + 1 },
			(_, i) => ({
				title: `Source ${i}`,
				url: `https://example.com/source/${i}`,
			}),
		);

		const validInputs: unknown[] = [
			VALID_DOC,
			{ ...VALID_DOC, links: [], sources: [] },
			{
				...VALID_DOC,
				infoUrl:
					"  HTTPS://Example.COM:443/festival/2026/?b=2&utm_source=ig&a=1#top  ",
				links: [
					{
						label: `  ${"x".repeat(200)}  `,
						url: "  https://tickets.example/festival#vip  ",
					},
				],
				sources: [
					{
						title: "  Official page  ",
						url: "  https://example.com/festival/2026  ",
					},
				],
			},
		];
		const rejectedInputs: unknown[] = [
			undefined,
			null,
			"invalid",
			[],
			{ infoUrlKey: SAMPLE_HASH },
			{ ...VALID_DOC, infoUrlKey: "A".repeat(64) },
			{ ...VALID_DOC, infoUrlKey: "a".repeat(63) },
			{ ...VALID_DOC, infoUrl: "javascript:alert(1)" },
			{ ...VALID_DOC, infoUrl: "https://alice:1234@example.com/event" },
			{ ...VALID_DOC, links: linksOverCap },
			{ ...VALID_DOC, sources: sourcesOverCap },
			{
				...VALID_DOC,
				links: [{ label: "   ", url: "https://tickets.example/festival" }],
			},
			{
				...VALID_DOC,
				links: [{ label: "a".repeat(201), url: "https://tickets.example/a" }],
			},
			{
				...VALID_DOC,
				links: [{ label: "Tickets", url: "ftp://tickets.example/a" }],
			},
			{
				...VALID_DOC,
				links: [
					{
						label: "Tickets",
						url: "https://tickets.example/a",
						userId: "user-1",
					},
				],
			},
			{
				...VALID_DOC,
				sources: [
					{
						title: "Official",
						url: "https://example.com/festival",
						email: "ana@example.com",
					},
				],
			},
			{ ...VALID_DOC, updatedAt: "2026-12-24T10:00:00.000Z" },
			{ ...VALID_DOC, expiresAt: new Date("invalid") },
			{ ...VALID_DOC, uid: "user-1" },
			{ ...VALID_DOC, userId: "user-1" },
			{ ...VALID_DOC, ownerId: "user-1" },
			{ ...VALID_DOC, email: "ana@example.com" },
			{ ...VALID_DOC, displayName: "Ana" },
			{ ...VALID_DOC, memberIds: ["user-1"] },
			{ ...VALID_DOC, extra: undefined },
		];

		for (const input of validInputs) {
			const expected = sourceParseSuggestedInfo(input);
			expect(expected).not.toBeNull();
			expect(copy.parseSuggestedInfo(input)).toEqual(expected);
		}
		for (const input of rejectedInputs) {
			expect(sourceParseSuggestedInfo(input)).toBeNull();
			expect(copy.parseSuggestedInfo(input)).toBeNull();
		}
	});

	test("stays dependency-free, does not import web or zod, and avoids localeCompare or backtracking slash regex", () => {
		const rawSource = readFileSync(fileURLToPath(FUNCTIONS_FILE_URL), "utf8");
		const code = stripComments(rawSource);
		const pkg = JSON.parse(
			readFileSync(fileURLToPath(FUNCTIONS_PKG_URL), "utf8"),
		) as {
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};

		expect(code).not.toMatch(/\bfrom\s*["']zod["']/);
		expect(code).not.toMatch(
			/\bfrom\s*["'][^"']*(?:apps\/web|\.\.\/\.\.\/web|@planu\/web)/,
		);
		expect(code).not.toMatch(/\.localeCompare\s*\(/);
		expect(code).not.toMatch(/\/\\\/\+\$\//);
		expect(pkg.dependencies ?? {}).not.toHaveProperty("zod");
		expect(pkg.devDependencies ?? {}).not.toHaveProperty("zod");
	});
});
