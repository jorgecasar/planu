import { describe, expect, it } from "vitest";
import { contrastRatio } from "../../domain/contrast.js";
import themeCss from "./theme-planu.css?raw";

const AA_TEXT = 4.5;
const AA_UI = 3;

/** Reads the `--wa-color-*` hex tokens (name without the prefix) of the rule whose selector list contains `marker`. */
function brandTokens(marker: string): Record<string, string> {
	const rule = themeCss
		.split("}")
		.find((chunk) => chunk.slice(0, chunk.lastIndexOf("{")).includes(marker));
	if (!rule) {
		throw new Error(`No rule for ${marker} in theme-planu.css`);
	}
	const tokens: Record<string, string> = {};
	for (const m of rule.matchAll(
		/--wa-(?:color-)?([a-z-]+):\s*(#[0-9a-f]{6});/gi,
	)) {
		const [, name, value] = m;
		if (name && value) {
			tokens[name] = value;
		}
	}
	return tokens;
}

const modes = [
	["light", ".wa-theme-planu.wa-light"],
	["dark", ".wa-theme-planu.wa-dark"],
] as const;

// Web Awesome's own neutrals are a cold gray made for its stock surfaces: on the
// plum ones, quiet buttons look disabled and field borders fall under 3:1.
describe("planu dark theme neutrals and brand pairs", () => {
	const t = brandTokens(".wa-theme-planu.wa-dark");
	const surfaces = ["surface-default", "surface-raised"];
	const pairs: [string, string, number][] = [
		...surfaces.flatMap((bg): [string, string, number][] => [
			["neutral-on-quiet", bg, AA_TEXT],
			["form-control-placeholder-color", bg, AA_TEXT],
			["neutral-border-loud", bg, AA_UI],
			["focus", bg, AA_UI],
		]),
		["brand-on-normal", "brand-fill-normal", AA_TEXT],
		["neutral-on-normal", "neutral-fill-normal", AA_TEXT],
		["neutral-on-quiet", "neutral-fill-quiet", AA_TEXT],
	];

	it.each(pairs)("%s on %s reaches %s:1", (fg, bg, min) => {
		const ratio = contrastRatio(t[fg] ?? "#000000", t[bg] ?? "#000000");
		expect(ratio).toBeGreaterThanOrEqual(min);
	});
});

describe.each(modes)("planu %s theme contrast", (_mode, marker) => {
	const t = brandTokens(marker);
	// Brand tokens are `brand-*`; page tokens are `surface-*` and `text-*`.
	const pair = (a: string, b: string): number => {
		const fg = t[a];
		const bg = t[b];
		if (!fg || !bg) {
			return 1;
		}
		return contrastRatio(fg, bg);
	};

	it.each([
		["brand-on-loud", "brand-fill-loud"],
		["brand-on-loud", "brand-fill-normal"],
		["brand-on-quiet", "brand-fill-quiet"],
		["text-normal", "surface-default"],
		["text-normal", "surface-raised"],
		["text-quiet", "surface-default"],
		["text-quiet", "surface-raised"],
		["text-link", "surface-default"],
		["text-link", "surface-raised"],
	])("text %s on %s reaches 4.5:1", (fg, bg) => {
		expect(t[fg]).toBeDefined();
		expect(t[bg]).toBeDefined();
		expect(pair(fg, bg)).toBeGreaterThanOrEqual(AA_TEXT);
	});

	it.each([
		["brand-border-loud", "brand-fill-quiet"],
		["brand-border-normal", "surface-default"],
		["brand-fill-loud", "surface-default"],
		["focus", "surface-default"],
		["focus", "surface-raised"],
	])("%s against %s reaches 3:1 (non-text UI)", (fg, bg) => {
		expect(t[fg]).toBeDefined();
		expect(t[bg]).toBeDefined();
		expect(pair(fg, bg)).toBeGreaterThanOrEqual(AA_UI);
	});
});
