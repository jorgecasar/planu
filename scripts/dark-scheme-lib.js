/**
 * Makes a stylesheet written for the `.wa-dark` class follow the system theme
 * on `.wa-auto`, so no dark value is written twice and no JavaScript is needed.
 */

const DARK_CLASS = /\.wa-dark(?![\w\\-])/g;
const GROUPING_AT_RULE = /^@(layer|supports|media|container)\b/;
const COMMENT = /\/\*[\s\S]*?\*\//g;

/** Index after the string, comment or escape starting at `i`; `i` if none does. */
function skipOpaque(css, i) {
	const char = css[i];
	if (char === "\\") return i + 2;
	if (char === "/" && css[i + 1] === "*") {
		const end = css.indexOf("*/", i + 2);
		return end < 0 ? css.length : end + 2;
	}
	if (char !== '"' && char !== "'") return i;
	let j = i + 1;
	while (j < css.length && css[j] !== char) j += css[j] === "\\" ? 2 : 1;
	return j + 1;
}

/** Next of `targets` outside strings, comments and brackets; else the length. */
function findTopLevel(css, from, targets) {
	let depth = 0;
	let i = from;
	while (i < css.length) {
		const next = skipOpaque(css, i);
		if (next > i) {
			i = next;
			continue;
		}
		const char = css[i];
		if (char === "(" || char === "[") depth += 1;
		else if (char === ")" || char === "]") depth -= 1;
		else if (depth === 0 && targets.includes(char)) return i;
		i += 1;
	}
	return css.length;
}

function findBlockEnd(css, open) {
	let depth = 1;
	let i = open;
	while (depth > 0) {
		i = findTopLevel(css, i + 1, "{}");
		if (i >= css.length) throw new Error("followSystemDark: unclosed block");
		depth += css[i] === "{" ? 1 : -1;
	}
	return i;
}

function splitSelectors(list) {
	const selectors = [];
	let start = 0;
	while (start <= list.length) {
		const comma = findTopLevel(list, start, ",");
		selectors.push(list.slice(start, comma).trim());
		start = comma + 1;
	}
	return selectors;
}

function toAutoSelectors(list) {
	return splitSelectors(list)
		.filter((selector) => selector.search(DARK_CLASS) >= 0)
		.map((selector) => selector.replace(DARK_CLASS, ".wa-auto"))
		.join(",");
}

/** The dark copy of one rule, or "" when nothing in it targets `.wa-dark`. */
function copyRule(prelude, body) {
	if (GROUPING_AT_RULE.test(prelude)) {
		const inner = copyDarkRules(body);
		return inner && `${prelude}{${inner}}`;
	}
	if (prelude.startsWith("@")) return "";
	const selectors = toAutoSelectors(prelude);
	return selectors && `${selectors}{${body}}`;
}

function copyDarkRules(css) {
	let copies = "";
	let start = 0;
	while (start < css.length) {
		const i = findTopLevel(css, start, "{};");
		if (css[i] !== "{") {
			start = i + 1;
			continue;
		}
		const end = findBlockEnd(css, i);
		const prelude = css.slice(start, i).replace(COMMENT, "").trim();
		copies += copyRule(prelude, css.slice(i + 1, end));
		start = end + 1;
	}
	return copies;
}

/**
 * @param {string} css
 * @returns {string} `css` unchanged, plus its dark rules for `.wa-auto`.
 */
export function followSystemDark(css) {
	const copies = copyDarkRules(css);
	return copies ? `${css}@media (prefers-color-scheme: dark){${copies}}` : css;
}
