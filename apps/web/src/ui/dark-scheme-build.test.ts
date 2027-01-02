import { describe, expect, test } from "vitest";
import buildLandingSource from "../../../../scripts/build-landing.js?raw";
import landingCss from "./landing/landing.css?raw";
import themePlanuCss from "./styles/theme-planu.css?raw";

const MODULE = "../../../../scripts/dark-scheme-lib.js";

interface DarkSchemeModule {
	followSystemDark: (css: string) => string;
}

async function loadDarkSchemeModule(): Promise<
	Partial<DarkSchemeModule> & { rejected?: string }
> {
	return import(/* @vite-ignore */ MODULE)
		.then((mod) => mod as DarkSchemeModule)
		.catch((error: unknown) => ({
			rejected: error instanceof Error ? error.name : String(error),
		}));
}

function parseStylesheet(css: string): CSSStyleSheet {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	return sheet;
}

function collectStyleRules(rules: CSSRuleList): CSSStyleRule[] {
	const out: CSSStyleRule[] = [];
	for (const rule of Array.from(rules)) {
		if (rule instanceof CSSStyleRule) {
			out.push(rule);
		} else if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
			out.push(...collectStyleRules(rule.cssRules));
		}
	}
	return out;
}

function collectLayerBlocks(rules: CSSRuleList): CSSLayerBlockRule[] {
	const out: CSSLayerBlockRule[] = [];
	for (const rule of Array.from(rules)) {
		if (rule instanceof CSSLayerBlockRule) {
			out.push(rule);
		} else if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) {
			out.push(...collectLayerBlocks(rule.cssRules));
		}
	}
	return out;
}

describe("followSystemDark (HU-1451)", () => {
	test("preserves original CSS unchanged and appends one dark prefers-color-scheme block", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			".wa-light{color:#2b1f3a;background:#fff9f2}.wa-dark{color:#fbf1e8;background:#1a1220}";
		const output = followSystemDark(input);

		expect(output.startsWith(input)).toBe(true);

		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		expect(sheet.cssRules).toHaveLength(1);

		const mediaRule = sheet.cssRules[0];
		expect(mediaRule).toBeInstanceOf(CSSMediaRule);
		expect((mediaRule as CSSMediaRule).conditionText).toBe(
			"(prefers-color-scheme: dark)",
		);

		const styleRules = collectStyleRules((mediaRule as CSSMediaRule).cssRules);
		expect(styleRules).toHaveLength(1);
		expect(styleRules[0]?.selectorText).toBe(".wa-auto");
		expect(styleRules[0]?.style.getPropertyValue("color")).toBe(
			"rgb(251, 241, 232)",
		);
		expect(styleRules[0]?.style.getPropertyValue("background")).toContain(
			"rgb(26, 18, 32)",
		);
	});

	test("drops non-.wa-dark selectors from comma lists and rewrites .wa-dark to .wa-auto", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			".wa-dark,.wa-invert,.wa-dark .wa-theme-default,.wa-light .wa-theme-default.wa-invert{color-scheme:dark;--wa-color-surface-default:#1a1220}";
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		const styleRules = collectStyleRules(sheet.cssRules);

		expect(styleRules).toHaveLength(1);
		const selectors = (styleRules[0]?.selectorText ?? "")
			.split(",")
			.map((s) => s.trim());
		expect(selectors).toEqual([".wa-auto", ".wa-auto .wa-theme-default"]);
		expect(
			styleRules[0]?.style
				.getPropertyValue("--wa-color-surface-default")
				.trim(),
		).toBe("#1a1220");
		expect(styleRules[0]?.style.getPropertyValue("color-scheme").trim()).toBe(
			"dark",
		);
	});

	test("matches only whole .wa-dark class names and ignores prefixes like .wa-darken", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			".wa-darken{--skip:1}.wa-dark-mode{--skip:2}.wa-dark_alt{--skip:3}.wa-theme-planu.wa-dark,.wa-dark:hover,.wa-dark>.card{--wa-color-text-normal:#fbf1e8}";
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		const styleRules = collectStyleRules(sheet.cssRules);

		expect(styleRules).toHaveLength(1);
		const selectorText = styleRules[0]?.selectorText ?? "";
		expect(selectorText).toContain(".wa-theme-planu.wa-auto");
		expect(selectorText).toContain(".wa-auto:hover");
		expect(selectorText).toMatch(/\.wa-auto\s*>\s*\.card/);
		expect(selectorText).not.toContain(".wa-dark");
		expect(appended).not.toContain("--skip");
	});

	test("preserves enclosing @layer blocks and cascade layer order", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			"@layer wa-native,wa-theme,wa-utilities;" +
			"@layer wa-theme{.wa-theme-planu{--c:light}.wa-dark{--c:default-dark}.wa-theme-planu.wa-dark{--c:planu-dark}}" +
			"@layer wa-utilities{.wa-dark .u{opacity:.5}}";
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);

		expect(sheet.cssRules).toHaveLength(1);
		const mediaRule = sheet.cssRules[0] as CSSMediaRule;
		expect(mediaRule).toBeInstanceOf(CSSMediaRule);

		const layers = collectLayerBlocks(mediaRule.cssRules);
		expect(layers.map((l) => l.name)).toEqual(["wa-theme", "wa-utilities"]);

		const themeRules = collectStyleRules(layers[0]?.cssRules ?? sheet.cssRules);
		expect(themeRules.map((r) => r.selectorText)).toEqual([
			".wa-auto",
			".wa-theme-planu.wa-auto",
		]);
		expect(themeRules[0]?.style.getPropertyValue("--c").trim()).toBe(
			"default-dark",
		);
		expect(themeRules[1]?.style.getPropertyValue("--c").trim()).toBe(
			"planu-dark",
		);

		const utilRules = collectStyleRules(layers[1]?.cssRules ?? sheet.cssRules);
		expect(utilRules).toHaveLength(1);
		expect(utilRules[0]?.selectorText).toBe(".wa-auto .u");
		expect(utilRules[0]?.style.getPropertyValue("opacity")).toBe("0.5");
	});

	test("preserves nested @layer, @supports, and @media wrappers around copied rules", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			"@layer wa-theme{@supports (color:oklch(0 0 0)){@media (min-width:40rem){.wa-dark .card{--bg:#261c30}.wa-light .card{--bg:#ffffff}}}}";
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);

		expect(sheet.cssRules).toHaveLength(1);
		const outerMedia = sheet.cssRules[0] as CSSMediaRule;
		expect(outerMedia).toBeInstanceOf(CSSMediaRule);
		expect(outerMedia.conditionText).toBe("(prefers-color-scheme: dark)");

		const layerRule = outerMedia.cssRules[0] as CSSLayerBlockRule;
		expect(layerRule).toBeInstanceOf(CSSLayerBlockRule);
		expect(layerRule.name).toBe("wa-theme");

		const supportsRule = layerRule.cssRules[0] as CSSSupportsRule;
		expect(supportsRule).toBeInstanceOf(CSSSupportsRule);

		const innerMedia = supportsRule.cssRules[0] as CSSMediaRule;
		expect(innerMedia).toBeInstanceOf(CSSMediaRule);
		expect(innerMedia.conditionText).toContain("40rem");

		const styleRules = collectStyleRules(innerMedia.cssRules);
		expect(styleRules).toHaveLength(1);
		expect(styleRules[0]?.selectorText).toBe(".wa-auto .card");
		expect(styleRules[0]?.style.getPropertyValue("--bg").trim()).toBe(
			"#261c30",
		);
	});

	test("handles :where() and :is() containing comma lists without splitting inside parentheses", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			":where(.wa-dark,.wa-dark .nested),.wa-light .skip{--a:1}" +
			":is(.wa-theme-planu.wa-dark,.wa-dark .wa-theme-planu),.plain{--b:2}";
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		const styleRules = collectStyleRules(sheet.cssRules);

		expect(styleRules).toHaveLength(2);
		expect(styleRules[0]?.selectorText).toContain(".wa-auto");
		expect(styleRules[0]?.selectorText).not.toContain(".wa-dark");
		expect(styleRules[0]?.selectorText).not.toContain(".wa-light");
		expect(styleRules[0]?.style.getPropertyValue("--a").trim()).toBe("1");

		expect(styleRules[1]?.selectorText).toContain(".wa-theme-planu.wa-auto");
		expect(styleRules[1]?.selectorText).toContain(".wa-auto .wa-theme-planu");
		expect(styleRules[1]?.selectorText).not.toContain(".wa-dark");
		expect(styleRules[1]?.selectorText).not.toContain(".plain");
		expect(styleRules[1]?.style.getPropertyValue("--b").trim()).toBe("2");
	});

	test("handles braces and .wa-dark literals inside CSS strings", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input =
			'.before{content:"} .wa-dark { color: red; }"}' +
			".before-single{content:'\\'}.wa-dark{x:1}'}" +
			'.wa-dark .after{content:"{ }";color:#fbf1e8}';
		const output = followSystemDark(input);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		const styleRules = collectStyleRules(sheet.cssRules);

		expect(styleRules).toHaveLength(1);
		expect(styleRules[0]?.selectorText).toBe(".wa-auto .after");
		expect(styleRules[0]?.style.getPropertyValue("content")).toBe('"{ }"');
		expect(styleRules[0]?.style.getPropertyValue("color")).toBe(
			"rgb(251, 241, 232)",
		);
	});

	test("produces no dark style rules when input has no .wa-dark selectors", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const input = ".wa-light{color:#2b1f3a}.wa-darken{color:#000}";
		const output = followSystemDark(input);

		expect(output.startsWith(input)).toBe(true);
		const appended = output.slice(input.length);
		const sheet = parseStylesheet(appended);
		expect(collectStyleRules(sheet.cssRules)).toHaveLength(0);
	});

	test("derives dark theme-planu tokens for .wa-auto without duplicating dark colours by hand", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		// Source stylesheets must not duplicate dark colours manually via prefers-color-scheme.
		expect(themePlanuCss).not.toMatch(/prefers-color-scheme:\s*dark/i);
		expect(landingCss).not.toMatch(/prefers-color-scheme:\s*dark/i);

		// Strip @import so CSSStyleSheet.replaceSync can parse the standalone file.
		const standaloneTheme = themePlanuCss.replace(/@import\s+[^;]+;/g, "");
		const output = followSystemDark(standaloneTheme);
		const appended = output.slice(standaloneTheme.length);
		const sheet = parseStylesheet(appended);
		const styleRules = collectStyleRules(sheet.cssRules);

		expect(styleRules.length).toBeGreaterThan(0);
		const planuDarkRule = styleRules.find((r) =>
			r.selectorText.includes(".wa-theme-planu.wa-auto"),
		);
		expect(planuDarkRule).toBeDefined();
		expect(
			planuDarkRule?.style
				.getPropertyValue("--wa-color-surface-default")
				.trim(),
		).toBe("#1a1220");
		expect(
			planuDarkRule?.style.getPropertyValue("--wa-color-text-normal").trim(),
		).toBe("#fbf1e8");
		expect(
			planuDarkRule?.style
				.getPropertyValue("--wa-color-brand-fill-loud")
				.trim(),
		).toBe("#ff8a70");
	});

	test("keeps light theme-planu tokens matching .wa-theme-planu.wa-auto", async () => {
		const mod = await loadDarkSchemeModule();
		expect(mod).toHaveProperty("followSystemDark");
		const { followSystemDark } = mod as DarkSchemeModule;

		const standaloneTheme = themePlanuCss.replace(/@import\s+[^;]+;/g, "");
		const output = followSystemDark(standaloneTheme);
		const sheet = parseStylesheet(output);

		const el = document.createElement("div");
		el.className = "wa-theme-planu wa-palette-default wa-auto";
		document.body.appendChild(el);
		const previous = document.adoptedStyleSheets;
		document.adoptedStyleSheets = [...previous, sheet];
		try {
			const style = getComputedStyle(el);
			expect(style.getPropertyValue("--wa-color-surface-default").trim()).toBe(
				"#fff9f2",
			);
			expect(style.getPropertyValue("--wa-color-text-normal").trim()).toBe(
				"#2b1f3a",
			);
		} finally {
			document.adoptedStyleSheets = previous;
			el.remove();
		}
	});

	test("build-landing.js applies followSystemDark to the compiled Web Awesome sheet before hashing", () => {
		const importIdx = buildLandingSource.indexOf("dark-scheme-lib.js");
		const callIdx = buildLandingSource.indexOf("followSystemDark(");
		const hashIdx = buildLandingSource.indexOf('createHash("sha256")');

		expect(importIdx).toBeGreaterThan(-1);
		expect(callIdx).toBeGreaterThan(importIdx);
		expect(hashIdx).toBeGreaterThan(callIdx);
	});
});
