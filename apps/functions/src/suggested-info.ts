/**
 * COPY of the SuggestedInfo contract in `apps/web/src/domain/suggested-info.ts`
 * (ADR 0035): `apps/functions` cannot import `apps/web`, and takes no zod.
 * `apps/web/arch/functions-suggested-info-copy.test.ts` fails on any drift.
 * Parsing is strict so the shared cache never carries personal data.
 */
export const SUGGESTED_INFO_TTL_DAYS = 30;
export const MAX_SUGGESTED_LINKS = 10;
export const MAX_SUGGESTED_SOURCES = 10;
const MAX_URL_LENGTH = 2048;
const MAX_TEXT_LENGTH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRACKING_PARAM = /^(utm_.*|fbclid|gclid)$/i;

export interface SuggestedLink {
	label: string;
	url: string;
}

export interface SuggestedSource {
	title: string;
	url: string;
}

export interface SuggestedInfo {
	infoUrlKey: string;
	infoUrl: string;
	links: SuggestedLink[];
	sources: SuggestedSource[];
	updatedAt: Date;
	expiresAt: Date;
}

/** An http(s) URL with a host, within the length cap and with no credentials. */
function isSharableUrl(value: string): boolean {
	if (value.length > MAX_URL_LENGTH || !/^https?:\/\/\S+$/i.test(value)) {
		return false;
	}
	const url = URL.parse(value);
	return (
		url !== null &&
		url.hostname !== "" &&
		url.username === "" &&
		url.password === ""
	);
}

function paramName(pair: string): string {
	return pair.split("=", 1).join("");
}

/** By UTF-16 code units: the key must not depend on the locale. */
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

/** A loop, not a regex, which would backtrack super-linearly. */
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

/** `data` as a record, or `null` if it is no object or has unlisted fields. */
function strictRecord(
	data: unknown,
	fields: readonly string[],
): Record<string, unknown> | null {
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		return null;
	}
	for (const key in data) {
		if (!fields.includes(key)) return null;
	}
	return data as Record<string, unknown>;
}

function parseText(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const text = value.trim();
	return text.length > 0 && text.length <= MAX_TEXT_LENGTH ? text : null;
}

function parseUrl(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const url = value.trim();
	return isSharableUrl(url) ? url : null;
}

function parseLink(data: unknown): SuggestedLink | null {
	const record = strictRecord(data, ["label", "url"]);
	if (record === null) return null;
	const label = parseText(record["label"]);
	const url = parseUrl(record["url"]);
	return label === null || url === null ? null : { label, url };
}

function parseSource(data: unknown): SuggestedSource | null {
	const record = strictRecord(data, ["title", "url"]);
	if (record === null) return null;
	const title = parseText(record["title"]);
	const url = parseUrl(record["url"]);
	return title === null || url === null ? null : { title, url };
}

/** Every item parsed, or `null` if any fails or there are more than `max`. */
function parseList<T>(
	data: unknown,
	max: number,
	parseItem: (item: unknown) => T | null,
): T[] | null {
	if (!Array.isArray(data) || data.length > max) return null;
	// `Array.from` visits holes, which `map` would skip and let through.
	const items = Array.from(data, parseItem);
	return items.every((item) => item !== null) ? items : null;
}

function parseDate(value: unknown): Date | null {
	return value instanceof Date && !Number.isNaN(value.getTime()) ? value : null;
}

const INFO_FIELDS = [
	"infoUrlKey",
	"infoUrl",
	"links",
	"sources",
	"updatedAt",
	"expiresAt",
] as const;

function parseKey(value: unknown): string | null {
	return typeof value === "string" && /^[0-9a-f]{64}$/.test(value)
		? value
		: null;
}

/** The document, or `null` when it does not match the contract. */
export function parseSuggestedInfo(data: unknown): SuggestedInfo | null {
	const record = strictRecord(data, INFO_FIELDS);
	if (record === null) return null;
	const rawUrl = record["infoUrl"];
	const parsed = {
		infoUrlKey: parseKey(record["infoUrlKey"]),
		infoUrl: typeof rawUrl === "string" ? normalizeInfoUrl(rawUrl) : null,
		links: parseList(record["links"], MAX_SUGGESTED_LINKS, parseLink),
		sources: parseList(record["sources"], MAX_SUGGESTED_SOURCES, parseSource),
		updatedAt: parseDate(record["updatedAt"]),
		expiresAt: parseDate(record["expiresAt"]),
	};
	return Object.values(parsed).includes(null)
		? null
		: (parsed as SuggestedInfo);
}
