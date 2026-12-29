/**
 * Links in free text, and the check behind an event's «More information»
 * link.
 *
 * Only http and https: anything else — `javascript:`, `data:`, `ftp:` — stays
 * text. The output is plain data the view renders with Lit's `html`, so
 * nothing in the text is ever parsed as HTML.
 */

/** The longest link stored; the Firestore rules apply the same cap. */
export const MAX_URL_LENGTH = 2048;

/** How many links of one text are read. */
const MAX_URLS_PER_TEXT = 3;

/** A piece of text; with `href`, a link that reads `text`. */
export interface TextSegment {
	text: string;
	href?: string;
}

/** An absolute http(s) URL with a host and no whitespace. */
export function isHttpUrl(value: string): boolean {
	if (!/^https?:\/\/\S+$/i.test(value)) return false;
	try {
		return new URL(value).hostname !== "";
	} catch {
		// Not parseable as a URL: it stays plain text.
		return false;
	}
}

/** A host with a domain ending, and whatever follows it: no scheme, no spaces. */
const BARE_ADDRESS = /^[^\s/:?#@]+\.\p{L}{2,}(:\d+)?([/?#]\S*)?$/u;

/** Adds `https://` to an address typed without it; anything else is only trimmed. */
export function completeHttpUrl(value: string): string {
	const trimmed = value.trim();
	return BARE_ADDRESS.test(trimmed) ? `https://${trimmed}` : trimmed;
}

const CANDIDATE = /https?:\/\/[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'»”’)\]]$/;

/** Drops sentence punctuation, keeping a bracket the link itself opened. */
function trimTrailing(url: string): string {
	let end = url;
	while (TRAILING.test(end)) {
		const last = end.at(-1);
		const open = last === ")" ? "(" : last === "]" ? "[" : "";
		if (open && end.split(open).length >= end.split(last as string).length) {
			break;
		}
		end = end.slice(0, -1);
	}
	return end;
}

/** Splits `text` into plain pieces and http(s) links, in order. */
export function linkify(text: string): TextSegment[] {
	const segments: TextSegment[] = [];
	let from = 0;
	for (const match of text.matchAll(CANDIDATE)) {
		const url = trimTrailing(match[0]);
		if (!isHttpUrl(url)) continue;
		if (match.index > from)
			segments.push({ text: text.slice(from, match.index) });
		segments.push({ text: url, href: url });
		from = match.index + url.length;
	}
	if (from < text.length) segments.push({ text: text.slice(from) });
	return segments;
}

/** The distinct http(s) links of `text` that can be stored, in order, capped. */
export function extractHttpUrls(text: string): string[] {
	const urls = linkify(text).flatMap(({ href }) =>
		href && href.length <= MAX_URL_LENGTH ? [href] : [],
	);
	return [...new Set(urls)].slice(0, MAX_URLS_PER_TEXT);
}

/** Whether `text` is one link and nothing else but surrounding whitespace. */
export function isOnlyUrl(text: string): boolean {
	const trimmed = text.trim();
	return extractHttpUrls(trimmed)[0] === trimmed;
}
