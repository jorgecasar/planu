/**
 * Suggested information of a public event (ADR 0035), cached in a collection
 * shared by everyone. So it carries no personal data: the schemas are strict
 * and any field not listed here rejects the whole document.
 */
import { z } from "zod";
import { isHttpUrl, MAX_URL_LENGTH } from "./linkify.js";

/** Days a suggestion lives after the date it is counted from. */
export const SUGGESTED_INFO_TTL_DAYS = 30;
export const MAX_SUGGESTED_LINKS = 10;
export const MAX_SUGGESTED_SOURCES = 10;
const MAX_TEXT_LENGTH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Campaign and click identifiers: they can single out whoever copied them. */
const TRACKING_PARAM = /^(utm_.*|fbclid|gclid)$/i;

/** An http(s) URL within the length cap and with no credentials in it. */
function isSharableUrl(value: string): boolean {
	if (value.length > MAX_URL_LENGTH || !isHttpUrl(value)) return false;
	const { username, password } = new URL(value);
	return username === "" && password === "";
}

function paramName(pair: string): string {
	return pair.split("=", 1).join("");
}

/** By UTF-16 code units: the key must not depend on the browser's locale. */
function compareParamNames(a: string, b: string): number {
	const left = paramName(a);
	const right = paramName(b);
	if (left === right) return 0;
	return left < right ? -1 : 1;
}

/** Sorts by name without re-encoding; repeated names keep their order. */
function normalizeQuery(search: string): string {
	return search
		.slice(1)
		.split("&")
		.filter((pair) => pair !== "" && !TRACKING_PARAM.test(paramName(pair)))
		.sort(compareParamNames)
		.join("&");
}

/** A loop, not `/\/+$/`, which backtracks super-linearly. */
function trimTrailingSlashes(path: string): string {
	let end = path.length;
	while (end > 0 && path[end - 1] === "/") end -= 1;
	return path.slice(0, end);
}

/** The canonical form of `raw`, or `null` when it cannot be shared. */
export function normalizeInfoUrl(raw: string): string | null {
	const value = raw.trim();
	if (!isSharableUrl(value)) return null;
	const url = new URL(value);
	url.hash = "";
	url.pathname = trimTrailingSlashes(url.pathname);
	url.search = normalizeQuery(url.search);
	// Percent-encoding can push a URL over the cap.
	return url.href.length > MAX_URL_LENGTH ? null : url.href;
}

/** Document key: SHA-256 of the normalized URL, in lowercase hex. */
export async function infoUrlKey(raw: string): Promise<string | null> {
	const url = normalizeInfoUrl(raw);
	if (url === null) return null;
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(url),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}

/** When a suggestion counted from `from` stops being kept. */
export function suggestedInfoExpiresAt(from: Date): Date {
	return new Date(from.getTime() + SUGGESTED_INFO_TTL_DAYS * DAY_MS);
}

const textSchema = z.string().trim().min(1).max(MAX_TEXT_LENGTH);
const urlSchema = z.string().trim().refine(isSharableUrl);
/** Stored normalized, so one person's tracking parameters reach nobody else. */
const infoUrlSchema = z.string().transform((raw, context) => {
	const url = normalizeInfoUrl(raw);
	if (url !== null) return url;
	context.addIssue({ code: "custom" });
	return z.NEVER;
});

export const suggestedLinkSchema = z.strictObject({
	label: textSchema,
	url: urlSchema,
});

export const suggestedSourceSchema = z.strictObject({
	title: textSchema,
	url: urlSchema,
});

export const suggestedInfoSchema = z.strictObject({
	infoUrlKey: z.string().regex(/^[0-9a-f]{64}$/),
	infoUrl: infoUrlSchema,
	links: z.array(suggestedLinkSchema).max(MAX_SUGGESTED_LINKS),
	sources: z.array(suggestedSourceSchema).max(MAX_SUGGESTED_SOURCES),
	updatedAt: z.date(),
	expiresAt: z.date(),
});

export type SuggestedLink = z.infer<typeof suggestedLinkSchema>;
export type SuggestedSource = z.infer<typeof suggestedSourceSchema>;
export type SuggestedInfo = z.infer<typeof suggestedInfoSchema>;

/** The document, or `null` when it does not match the schema. */
export function parseSuggestedInfo(data: unknown): SuggestedInfo | null {
	const result = suggestedInfoSchema.safeParse(data);
	return result.success ? result.data : null;
}
