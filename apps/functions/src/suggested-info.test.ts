import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
	infoUrlKey,
	MAX_SUGGESTED_LINKS,
	MAX_SUGGESTED_SOURCES,
	normalizeInfoUrl,
	parseSuggestedInfo,
	SUGGESTED_INFO_TTL_DAYS,
	type SuggestedInfo,
	type SuggestedLink,
	type SuggestedSource,
	suggestedInfoExpiresAt,
} from "./suggested-info.js";

const MAX_URL_LENGTH = 2048;
const SAMPLE_HASH = "a".repeat(64);
const UPDATED_AT = new Date("2026-12-24T10:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-23T10:00:00.000Z");

const VALID_LINK: SuggestedLink = {
	label: "Tickets",
	url: "https://tickets.example/festival#vip",
};

const VALID_SOURCE: SuggestedSource = {
	title: "Festival Official Page",
	url: "https://example.com/festival/2026",
};

const VALID_INFO: SuggestedInfo = {
	infoUrlKey: SAMPLE_HASH,
	infoUrl: "https://example.com/festival/2026",
	links: [VALID_LINK],
	sources: [VALID_SOURCE],
	updatedAt: UPDATED_AT,
	expiresAt: EXPIRES_AT,
};

function sha256Hex(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

describe("normalizeInfoUrl", () => {
	test("trims whitespace and lowercases scheme and host while keeping path case", () => {
		expect(normalizeInfoUrl("  HTTPS://Example.COM/Festival/Rock-2026  ")).toBe(
			"https://example.com/Festival/Rock-2026",
		);
	});

	test("drops default ports for http and https while keeping custom ports", () => {
		expect(normalizeInfoUrl("https://example.com:443/event")).toBe(
			"https://example.com/event",
		);
		expect(normalizeInfoUrl("http://example.com:80/event")).toBe(
			"http://example.com/event",
		);
		expect(normalizeInfoUrl("https://example.com:8443/event")).toBe(
			"https://example.com:8443/event",
		);
	});

	test("strips fragments and trailing slashes on non-root paths", () => {
		expect(normalizeInfoUrl("https://example.com/festival/2026/#tickets")).toBe(
			"https://example.com/festival/2026",
		);
		expect(normalizeInfoUrl("https://example.com/festival/2026///")).toBe(
			"https://example.com/festival/2026",
		);
		expect(normalizeInfoUrl(`https://example.com/a${"/".repeat(1000)}`)).toBe(
			"https://example.com/a",
		);
	});

	test("normalizes root URLs with and without trailing slash to the same value", () => {
		const withSlash = normalizeInfoUrl("https://example.com/");
		const withoutSlash = normalizeInfoUrl("https://example.com");

		expect(withSlash).not.toBeNull();
		expect(withSlash).toBe(withoutSlash);
	});

	test("sorts query parameters by UTF-16 code units, keeps repeated names in order, and strips tracking parameters", () => {
		expect(
			normalizeInfoUrl(
				"https://example.com/event?b=2&utm_source=social&a=1&FBCLID=123&gclid=456&UTM_MEDIUM=post",
			),
		).toBe("https://example.com/event?a=1&b=2");
		expect(
			normalizeInfoUrl("https://example.com/event?utm_campaign=launch"),
		).toBe("https://example.com/event");
		// Code-unit order puts uppercase "B" (66) before lowercase "a" (97), unlike localeCompare.
		expect(normalizeInfoUrl("https://example.com/event?a=1&B=2")).toBe(
			"https://example.com/event?B=2&a=1",
		);
		expect(
			normalizeInfoUrl("https://example.com/event?tag=second&tag=first"),
		).toBe("https://example.com/event?tag=second&tag=first");
		expect(normalizeInfoUrl("https://example.com/event?b=2&&a=1&")).toBe(
			"https://example.com/event?a=1&b=2",
		);
	});

	test("accepts an http(s) URL right at the length cap", () => {
		const prefix = "https://example.com/";
		const exact = `${prefix}${"a".repeat(MAX_URL_LENGTH - prefix.length)}`;

		expect(normalizeInfoUrl(exact)).toBe(exact);
	});

	test("rejects a URL whose percent-encoded form exceeds the length cap", () => {
		const expanded = `https://example.com/${"é".repeat(400)}${"a".repeat(1600)}`;

		expect(expanded.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
		expect(normalizeInfoUrl(expanded)).toBeNull();
	});

	test.each([
		"",
		"   ",
		"example.com/event",
		"/relative/path",
		"javascript:alert(1)",
		"data:text/html,<p>hi</p>",
		"ftp://example.com/event",
		"mailto:ana@example.com",
		"tel:+34123456789",
		"file:///etc/hosts",
		"https://example.com/my event",
		"https://alice@example.com/event",
		"https://alice:1234@example.com/event",
		"https://:1234@example.com/event",
		`https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
	])("rejects invalid or unsafe url %j", (raw) => {
		expect(normalizeInfoUrl(raw)).toBeNull();
	});
});

describe("infoUrlKey", () => {
	test("hashes the normalized infoUrl to a 64-char lowercase hex SHA-256 digest", async () => {
		const canonical = "https://example.com/festival/2026?a=1&b=2";
		const expected = sha256Hex(canonical);
		const digest = await infoUrlKey(
			"  HTTPS://Example.COM:443/festival/2026/?b=2&utm_source=ig&a=1#info  ",
		);

		expect(digest).toBe(expected);
		expect(digest).toMatch(/^[0-9a-f]{64}$/);
	});

	test("maps equivalent URLs to the same key", async () => {
		const first = await infoUrlKey("https://example.com/event?a=1&b=2");
		const second = await infoUrlKey(
			"  HTTPS://EXAMPLE.COM:443/event/?b=2&a=1&utm_campaign=spring#top ",
		);
		const rootA = await infoUrlKey("https://example.com");
		const rootB = await infoUrlKey("https://example.com/");

		expect(first).not.toBeNull();
		expect(first).toBe(second);
		expect(rootA).not.toBeNull();
		expect(rootA).toBe(rootB);
	});

	test("maps different URLs to different keys", async () => {
		const base = await infoUrlKey("https://example.com/Event?id=1");
		const otherPathCase = await infoUrlKey("https://example.com/event?id=1");
		const otherQuery = await infoUrlKey("https://example.com/Event?id=2");
		const otherHost = await infoUrlKey("https://other.example/Event?id=1");

		expect(base).not.toBe(otherPathCase);
		expect(base).not.toBe(otherQuery);
		expect(base).not.toBe(otherHost);
	});

	test.each([
		"",
		"javascript:alert(1)",
		"ftp://example.com/event",
		"mailto:ana@example.com",
		"https://alice:1234@example.com/event",
	])("returns null for invalid url %j", async (raw) => {
		expect(await infoUrlKey(raw)).toBeNull();
	});
});

describe("suggestedInfoExpiresAt", () => {
	test("uses a 30-day TTL from the reference date without mutating it", () => {
		const end = new Date("2026-07-10T22:00:00.000Z");
		const originalTime = end.getTime();
		const expires = suggestedInfoExpiresAt(end);

		expect(SUGGESTED_INFO_TTL_DAYS).toBe(30);
		expect(expires.getTime() - originalTime).toBe(30 * 24 * 60 * 60 * 1000);
		expect(end.getTime()).toBe(originalTime);
	});
});

describe("parseSuggestedInfo", () => {
	test("accepts a complete shared suggested info document", () => {
		expect(parseSuggestedInfo(VALID_INFO)).toEqual(VALID_INFO);
	});

	test("accepts empty links and sources lists for negative cache entries", () => {
		const parsed = parseSuggestedInfo({
			...VALID_INFO,
			links: [],
			sources: [],
		});

		expect(parsed).toEqual({
			...VALID_INFO,
			links: [],
			sources: [],
		});
	});

	test("normalizes infoUrl and trims link and source fields", () => {
		const parsed = parseSuggestedInfo({
			...VALID_INFO,
			infoUrl:
				"  HTTPS://Example.COM:443/festival/2026/?b=2&utm_source=ig&a=1#top  ",
			links: [
				{
					label: `  ${"a".repeat(200)}  `,
					url: "  https://tickets.example/festival#vip  ",
				},
			],
			sources: [
				{
					title: "  Festival home  ",
					url: "  https://example.com/festival  ",
				},
			],
		});

		expect(parsed).toEqual({
			...VALID_INFO,
			infoUrl: "https://example.com/festival/2026?a=1&b=2",
			links: [
				{
					label: "a".repeat(200),
					url: "https://tickets.example/festival#vip",
				},
			],
			sources: [
				{
					title: "Festival home",
					url: "https://example.com/festival",
				},
			],
		});
	});

	test("caps links and sources at their maximum sizes", () => {
		const linksAtCap = Array.from({ length: MAX_SUGGESTED_LINKS }, (_, i) => ({
			label: `Link ${i}`,
			url: `https://example.com/link/${i}`,
		}));
		const sourcesAtCap = Array.from(
			{ length: MAX_SUGGESTED_SOURCES },
			(_, i) => ({
				title: `Source ${i}`,
				url: `https://example.com/source/${i}`,
			}),
		);

		expect(MAX_SUGGESTED_LINKS).toBe(10);
		expect(MAX_SUGGESTED_SOURCES).toBe(10);
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				links: linksAtCap,
				sources: sourcesAtCap,
			}),
		).toEqual({
			...VALID_INFO,
			links: linksAtCap,
			sources: sourcesAtCap,
		});
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				links: [...linksAtCap, VALID_LINK],
			}),
		).toBeNull();
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				sources: [...sourcesAtCap, VALID_SOURCE],
			}),
		).toBeNull();
	});

	test.each([
		["uppercase hex", "A".repeat(64)],
		["too short", "a".repeat(63)],
		["too long", "a".repeat(65)],
		["non-hex", "g".repeat(64)],
		["whitespace padded", ` ${SAMPLE_HASH} `],
		["raw url with slashes", "https://example.com/festival/2026"],
		["empty", ""],
	])("rejects invalid infoUrlKey (%s)", (_, badHash) => {
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				infoUrlKey: badHash,
			}),
		).toBeNull();
	});

	test.each([
		"",
		"javascript:alert(1)",
		"mailto:ana@example.com",
		"ftp://example.com/event",
		"https://alice:1234@example.com/event",
		`https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
	])("rejects invalid infoUrl %j", (badUrl) => {
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				infoUrl: badUrl,
			}),
		).toBeNull();
	});

	test.each([
		["empty label", { label: "   ", url: VALID_LINK.url }],
		["label over 200 chars", { label: "a".repeat(201), url: VALID_LINK.url }],
		["javascript url", { label: "Tickets", url: "javascript:alert(1)" }],
		["mailto url", { label: "Contact", url: "mailto:ana@example.com" }],
		["ftp url", { label: "Files", url: "ftp://example.com/files" }],
		[
			"url with credentials",
			{ label: "Tickets", url: "https://alice:1234@example.com/tickets" },
		],
		[
			"oversized url",
			{
				label: "Tickets",
				url: `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
			},
		],
		["extra personal field", { ...VALID_LINK, userId: "user-1" }],
		["extra undefined field", { ...VALID_LINK, extra: undefined }],
		["non-object entry", "https://tickets.example/festival"],
	])("rejects invalid link (%s)", (_, badLink) => {
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				links: [badLink],
			}),
		).toBeNull();
	});

	test.each([
		["empty title", { title: "   ", url: VALID_SOURCE.url }],
		["title over 200 chars", { title: "a".repeat(201), url: VALID_SOURCE.url }],
		["javascript url", { title: "Source", url: "javascript:alert(1)" }],
		["mailto url", { title: "Source", url: "mailto:ana@example.com" }],
		["ftp url", { title: "Source", url: "ftp://example.com/source" }],
		[
			"url with credentials",
			{ title: "Source", url: "https://alice:1234@example.com/source" },
		],
		[
			"oversized url",
			{
				title: "Source",
				url: `https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
			},
		],
		["extra personal field", { ...VALID_SOURCE, email: "ana@example.com" }],
		["extra undefined field", { ...VALID_SOURCE, extra: undefined }],
		["non-object entry", null],
	])("rejects invalid source (%s)", (_, badSource) => {
		expect(
			parseSuggestedInfo({
				...VALID_INFO,
				sources: [badSource],
			}),
		).toBeNull();
	});

	test.each(["updatedAt", "expiresAt"] as const)(
		"rejects non-Date or invalid Date values for %s",
		(field) => {
			for (const bad of [
				"2026-12-24T10:00:00.000Z",
				1766570400000,
				null,
				undefined,
				new Date("invalid"),
			]) {
				expect(
					parseSuggestedInfo({
						...VALID_INFO,
						[field]: bad,
					}),
				).toBeNull();
			}
		},
	);

	test.each([
		["uid", { uid: "user-1" }],
		["userId", { userId: "user-1" }],
		["ownerId", { ownerId: "user-1" }],
		["email", { email: "ana@example.com" }],
		["emailHash", { emailHash: "b".repeat(64) }],
		["displayName", { displayName: "Ana" }],
		["photoURL", { photoURL: "https://example.com/avatar.png" }],
		["memberIds", { memberIds: ["user-1"] }],
		["roles", { roles: { "user-1": "viewer" } }],
		["createdBy", { createdBy: "user-1" }],
		["invitedBy", { invitedBy: "user-1" }],
		["updatedBy", { updatedBy: "user-1" }],
		["unknown extra key", { extra: "nope" }],
		["unknown undefined key", { userId: undefined }],
	])("rejects documents carrying extra or personal fields (%s)", (_, extra) => {
		expect(parseSuggestedInfo({ ...VALID_INFO, ...extra })).toBeNull();
	});

	test.each([
		["undefined", undefined],
		["null", null],
		["primitive", "invalid"],
		["array", []],
		["missing required fields", { infoUrlKey: SAMPLE_HASH }],
		["non-array links", { ...VALID_INFO, links: "none" }],
		["non-array sources", { ...VALID_INFO, sources: {} }],
	])("returns null when data is %s", (_, input) => {
		expect(parseSuggestedInfo(input)).toBeNull();
	});
});
