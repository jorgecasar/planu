import { describe, expect, expectTypeOf, test } from "vitest";
import { MAX_URL_LENGTH } from "./linkify.js";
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
	suggestedInfoSchema,
	suggestedLinkSchema,
	suggestedSourceSchema,
} from "./suggested-info.js";

const VALID_KEY = "a".repeat(64);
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
	infoUrlKey: VALID_KEY,
	infoUrl: "https://example.com/festival/2026",
	links: [VALID_LINK],
	sources: [VALID_SOURCE],
	updatedAt: UPDATED_AT,
	expiresAt: EXPIRES_AT,
};

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return Array.from(new Uint8Array(digest))
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

describe("normalizeInfoUrl", () => {
	test("trims whitespace and lowercases scheme and host while keeping path case", () => {
		expect(normalizeInfoUrl("  HTTPS://Example.COM/Festival/Rock-2026  ")).toBe(
			"https://example.com/Festival/Rock-2026",
		);
	});

	test("drops default ports for http and https", () => {
		expect(normalizeInfoUrl("https://example.com:443/event")).toBe(
			"https://example.com/event",
		);
		expect(normalizeInfoUrl("http://example.com:80/event")).toBe(
			"http://example.com/event",
		);
	});

	test("strips fragments and trailing slashes on non-root paths", () => {
		expect(normalizeInfoUrl("https://example.com/festival/2026/#tickets")).toBe(
			"https://example.com/festival/2026",
		);
		expect(normalizeInfoUrl("https://example.com/festival/2026///")).toBe(
			"https://example.com/festival/2026",
		);
	});

	test("normalizes root URLs with and without trailing slash to the same value", () => {
		const withSlash = normalizeInfoUrl("https://example.com/");
		const withoutSlash = normalizeInfoUrl("https://example.com");

		expect(withSlash).not.toBeNull();
		expect(withSlash).toBe(withoutSlash);
	});

	test("sorts query parameters and strips common tracking parameters", () => {
		expect(
			normalizeInfoUrl(
				"https://example.com/event?b=2&utm_source=social&a=1&fbclid=123&gclid=456&utm_medium=post",
			),
		).toBe("https://example.com/event?a=1&b=2");
		expect(
			normalizeInfoUrl("https://example.com/event?utm_campaign=launch"),
		).toBe("https://example.com/event");
	});

	test.each([
		"",
		"   ",
		"example.com/event",
		"javascript:alert(1)",
		"data:text/html,<p>hi</p>",
		"ftp://example.com/event",
		"mailto:ana@example.com",
		"tel:+34123456789",
		"https://alice@example.com/event",
		"https://alice:1234@example.com/event",
		`https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
	])("rejects invalid or unsafe url %j", (raw) => {
		expect(normalizeInfoUrl(raw)).toBeNull();
	});
});

describe("infoUrlKey", () => {
	test("hashes the normalized infoUrl to a 64-char lowercase hex SHA-256 digest", async () => {
		const canonical = "https://example.com/festival/2026?a=1&b=2";
		const expected = await sha256Hex(canonical);
		const key = await infoUrlKey(
			"  HTTPS://Example.COM:443/festival/2026/?b=2&utm_source=ig&a=1#info  ",
		);

		expect(key).toBe(expected);
		expect(key).toMatch(/^[0-9a-f]{64}$/);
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
		"mailto:ana@example.com",
		"https://alice:1234@example.com/event",
	])("returns null for invalid url %j", async (raw) => {
		expect(await infoUrlKey(raw)).toBeNull();
	});
});

describe("TTL", () => {
	test("uses a 30-day TTL from the reference date without mutating it", () => {
		const end = new Date("2026-07-10T22:00:00.000Z");
		const originalTime = end.getTime();
		const expires = suggestedInfoExpiresAt(end);

		expect(SUGGESTED_INFO_TTL_DAYS).toBe(30);
		expect(expires.getTime() - originalTime).toBe(30 * 24 * 60 * 60 * 1000);
		expect(end.getTime()).toBe(originalTime);
	});
});

describe("suggestedLinkSchema and suggestedSourceSchema", () => {
	test("accepts and trims valid links and sources", () => {
		const link = suggestedLinkSchema.safeParse({
			label: "  Official tickets  ",
			url: "  https://tickets.example/festival#vip  ",
		});
		const source = suggestedSourceSchema.safeParse({
			title: "  Festival home  ",
			url: "  https://example.com/festival  ",
		});

		expect(link.success).toBe(true);
		expect(link.data).toEqual({
			label: "Official tickets",
			url: "https://tickets.example/festival#vip",
		});
		expect(source.success).toBe(true);
		expect(source.data).toEqual({
			title: "Festival home",
			url: "https://example.com/festival",
		});
	});

	test.each([
		["empty label", { label: "   ", url: VALID_LINK.url }],
		["label over 200 chars", { label: "a".repeat(201), url: VALID_LINK.url }],
		["javascript url", { label: "Tickets", url: "javascript:alert(1)" }],
		["mailto url", { label: "Contact", url: "mailto:ana@example.com" }],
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
	])("suggestedLinkSchema rejects %s", (_, input) => {
		expect(suggestedLinkSchema.safeParse(input).success).toBe(false);
	});

	test.each([
		["empty title", { title: "   ", url: VALID_SOURCE.url }],
		["title over 200 chars", { title: "a".repeat(201), url: VALID_SOURCE.url }],
		["javascript url", { title: "Source", url: "javascript:alert(1)" }],
		["mailto url", { title: "Source", url: "mailto:ana@example.com" }],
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
	])("suggestedSourceSchema rejects %s", (_, input) => {
		expect(suggestedSourceSchema.safeParse(input).success).toBe(false);
	});
});

describe("suggestedInfoSchema", () => {
	test("accepts a complete shared suggested info document and exposes typed shape", () => {
		const result = suggestedInfoSchema.safeParse(VALID_INFO);

		expect(result.success).toBe(true);
		expect(result.data).toEqual(VALID_INFO);
		expectTypeOf<SuggestedInfo["links"]>().toEqualTypeOf<SuggestedLink[]>();
		expectTypeOf<SuggestedInfo["sources"]>().toEqualTypeOf<SuggestedSource[]>();
	});

	test("accepts empty links and sources lists for negative cache entries", () => {
		const result = suggestedInfoSchema.safeParse({
			...VALID_INFO,
			links: [],
			sources: [],
		});

		expect(result.success).toBe(true);
		expect(result.data?.links).toEqual([]);
		expect(result.data?.sources).toEqual([]);
	});

	test.each([
		["uppercase hex", "A".repeat(64)],
		["too short", "a".repeat(63)],
		["too long", "a".repeat(65)],
		["non-hex", "g".repeat(64)],
		["raw url with slashes", "https://example.com/festival/2026"],
		["empty", ""],
	])("rejects invalid infoUrlKey (%s)", (_, badKey) => {
		const result = suggestedInfoSchema.safeParse({
			...VALID_INFO,
			infoUrlKey: badKey,
		});

		expect(result.success).toBe(false);
	});

	test.each([
		"",
		"javascript:alert(1)",
		"mailto:ana@example.com",
		"ftp://example.com/event",
		"https://alice:1234@example.com/event",
		`https://example.com/${"a".repeat(MAX_URL_LENGTH)}`,
	])("rejects invalid infoUrl %j", (badUrl) => {
		const result = suggestedInfoSchema.safeParse({
			...VALID_INFO,
			infoUrl: badUrl,
		});

		expect(result.success).toBe(false);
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

		expect(MAX_SUGGESTED_LINKS).toBeGreaterThan(0);
		expect(MAX_SUGGESTED_SOURCES).toBeGreaterThan(0);
		expect(
			suggestedInfoSchema.safeParse({
				...VALID_INFO,
				links: linksAtCap,
				sources: sourcesAtCap,
			}).success,
		).toBe(true);
		expect(
			suggestedInfoSchema.safeParse({
				...VALID_INFO,
				links: [...linksAtCap, VALID_LINK],
			}).success,
		).toBe(false);
		expect(
			suggestedInfoSchema.safeParse({
				...VALID_INFO,
				sources: [...sourcesAtCap, VALID_SOURCE],
			}).success,
		).toBe(false);
	});

	test.each(["updatedAt", "expiresAt"] as const)(
		"rejects non-Date values for %s",
		(field) => {
			for (const bad of [
				"2026-12-24T10:00:00.000Z",
				1766570400000,
				null,
				new Date("invalid"),
			]) {
				const result = suggestedInfoSchema.safeParse({
					...VALID_INFO,
					[field]: bad,
				});
				expect(result.success).toBe(false);
			}
		},
	);

	test("schema defines no personal data fields", () => {
		const fields = Object.keys(suggestedInfoSchema.shape);
		const personalFields = [
			"uid",
			"userId",
			"ownerId",
			"email",
			"emailHash",
			"displayName",
			"photoURL",
			"memberIds",
			"roles",
			"createdBy",
			"invitedBy",
			"updatedBy",
		];

		for (const field of personalFields) {
			expect(fields).not.toContain(field);
		}
	});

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
	])("rejects documents carrying personal data (%s)", (_, extra) => {
		const result = suggestedInfoSchema.safeParse({ ...VALID_INFO, ...extra });

		expect(result.success).toBe(false);
	});
});

describe("parseSuggestedInfo", () => {
	test("returns the parsed document when valid", () => {
		expect(parseSuggestedInfo(VALID_INFO)).toEqual(VALID_INFO);
	});

	test.each([
		["undefined", undefined],
		["null", null],
		["primitive", "invalid"],
		["missing required fields", { infoUrlKey: VALID_KEY }],
		["personal data attached", { ...VALID_INFO, userId: "user-1" }],
	])("returns null when data is %s", (_, input) => {
		expect(parseSuggestedInfo(input)).toBeNull();
	});
});
