/**
 * Readable text out of a fetched page (issue #778), for the text-to-event
 * generator. No DOM and no dependency: the HTML is untrusted and only read,
 * never rendered, so a forgiving single pass is enough. Scripts, styles and
 * other non-visible content are dropped; the page description and any
 * schema.org JSON-LD (often the event itself: name, dates, place) go first.
 */

export const MAX_TEXT_CHARS = 20_000;

const MAX_TITLE_CHARS = 300;
const MAX_STRUCTURED_CHARS = 5_000;

export interface PageText {
	title: string;
	text: string;
}

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	euro: "€",
	copy: "©",
	reg: "®",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	laquo: "«",
	raquo: "»",
	ldquo: "“",
	rdquo: "”",
	lsquo: "‘",
	rsquo: "’",
	middot: "·",
	deg: "°",
	iexcl: "¡",
	iquest: "¿",
	ordf: "ª",
	ordm: "º",
};
for (const [letter, upper] of [
	["a", "A"],
	["e", "E"],
	["i", "I"],
	["o", "O"],
	["u", "U"],
] as const) {
	const base = { a: 0xe0, e: 0xe8, i: 0xec, o: 0xf2, u: 0xf9 }[letter];
	// grave, acute, circ, (tilde for a/o), uml: the Latin-1 layout.
	const marks = ["grave", "acute", "circ"] as const;
	marks.forEach((mark, i) => {
		NAMED[`${letter}${mark}`] = String.fromCodePoint(base + i);
		NAMED[`${upper}${mark}`] = String.fromCodePoint(base + i - 0x20);
	});
	const uml = letter === "a" || letter === "o" ? base + 4 : base + 3;
	NAMED[`${letter}uml`] = String.fromCodePoint(uml);
	NAMED[`${upper}uml`] = String.fromCodePoint(uml - 0x20);
}
Object.assign(NAMED, {
	atilde: "ã",
	Atilde: "Ã",
	otilde: "õ",
	Otilde: "Õ",
	ntilde: "ñ",
	Ntilde: "Ñ",
	ccedil: "ç",
	Ccedil: "Ç",
});

export function decodeEntities(text: string): string {
	return text.replace(
		/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,
		(entity, body: string) => {
			if (body.startsWith("#")) {
				const code =
					body[1] === "x" || body[1] === "X"
						? Number.parseInt(body.slice(2), 16)
						: Number.parseInt(body.slice(1), 10);
				return code > 0 &&
					code <= 0x10ffff &&
					!(code >= 0xd800 && code <= 0xdfff)
					? String.fromCodePoint(code)
					: entity;
			}
			return Object.hasOwn(NAMED, body) ? (NAMED[body] ?? entity) : entity;
		},
	);
}

const clean = (text: string): string =>
	decodeEntities(text).replace(/\s+/g, " ").trim();

/** The value of an attribute in one tag's source, decoded. */
function attribute(tag: string, name: string): string | undefined {
	const match = new RegExp(
		`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
		"i",
	).exec(tag);
	if (!match) return undefined;
	return clean(match[1] ?? match[2] ?? match[3] ?? "");
}

/** Elements whose content is never visible text. */
const HIDDEN: ReadonlySet<string> = new Set([
	"script",
	"style",
	"noscript",
	"template",
	"svg",
	"math",
	"iframe",
	"object",
	"canvas",
	"title",
	"select",
]);

const BLOCK: ReadonlySet<string> = new Set(
	(
		"p div br hr li ul ol dl dt dd h1 h2 h3 h4 h5 h6 tr td th table section " +
		"article header footer main aside nav blockquote pre address figure " +
		"figcaption time form fieldset legend details summary option"
	).split(" "),
);

/** Same length as the input, unlike `toLowerCase()`: the offsets are shared. */
const asciiLowerCase = (text: string): string =>
	text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** Where `</name` starts at or after `from`, or the end of the page. */
function closingTag(lower: string, name: string, from: number): number {
	const close = `</${name}`;
	let at = lower.indexOf(close, from);
	while (at !== -1 && /[^\s/>]/.test(lower[at + close.length] ?? "")) {
		at = lower.indexOf(close, at + close.length);
	}
	return at === -1 ? lower.length : at;
}

/**
 * One pass, and never back: the page is hostile until proven otherwise, and
 * regexes that look for a closing tag from every opening one take time
 * squared in its size (100 KB of `<meta ` blocked the function for 28 s).
 */
export function htmlToText(html: string): PageText {
	const lower = asciiLowerCase(html);
	const structured: string[] = [];
	const visible: string[] = [];
	let titleTag: string | undefined;
	let metaTitle: string | undefined;
	let description: string | undefined;
	let inHead = false;

	const readMeta = (tag: string): void => {
		const key = (
			attribute(tag, "property") ?? attribute(tag, "name")
		)?.toLowerCase();
		if (key === "og:title" || key === "twitter:title") {
			metaTitle ||= attribute(tag, "content");
		} else if (key === "description" || key === "og:description") {
			description ||= attribute(tag, "content");
		}
	};

	const readHidden = (name: string, tag: string, content: string): void => {
		if (name === "title") {
			titleTag ??= clean(content);
		} else if (
			name === "script" &&
			attribute(tag, "type")?.toLowerCase().startsWith("application/ld+json")
		) {
			const json = content.replace(/\s+/g, " ").trim();
			if (/"@type"\s*:\s*"[^"]*Event"/i.test(json)) {
				structured.push(json.slice(0, MAX_STRUCTURED_CHARS));
			}
		}
	};

	let at = 0;
	while (at < html.length) {
		const open = html.indexOf("<", at);
		const textEnd = open === -1 ? html.length : open;
		// Source line breaks are only whitespace: lines come from block elements.
		if (!inHead) visible.push(html.slice(at, textEnd).replace(/\s+/g, " "));
		if (open === -1) break;

		const isComment = html.startsWith("<!--", open);
		const end = html.indexOf(isComment ? "-->" : ">", open);
		// Unclosed: it hides everything after it, so nothing of it leaks.
		if (end === -1) break;
		at = end + (isComment ? 3 : 1);
		if (isComment) continue;

		// The whole name, or `<svg-icon>` would hide the page like `<svg>`. The
		// slice is longer than any name looked for, so a cut one matches none.
		const [, slash, name = ""] =
			/^<(\/?)([a-z][^\s/>]*)/.exec(lower.slice(open, open + 16)) ?? [];
		if (BLOCK.has(name)) visible.push("\n");
		if (name === "head") inHead = !slash;
		if (name === "body") inHead = false;
		if (slash) continue;

		const tag = html.slice(open, at);
		if (name === "meta") readMeta(tag);
		// Only drawings and formulas can close in their own tag.
		const selfClosed =
			(name === "svg" || name === "math") && tag.endsWith("/>");
		if (HIDDEN.has(name) && !selfClosed) {
			const close = closingTag(lower, name, at);
			readHidden(name, tag, html.slice(at, close));
			at = close;
		}
	}

	const lines = [
		description ?? "",
		...structured,
		...visible.join("").split("\n").map(clean),
	].filter((line) => line.length > 0);
	return {
		title: (metaTitle || titleTag || "").slice(0, MAX_TITLE_CHARS),
		text: lines.join("\n").slice(0, MAX_TEXT_CHARS),
	};
}
