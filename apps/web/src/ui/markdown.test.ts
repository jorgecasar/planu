import WaMarkdown from "@awesome.me/webawesome/dist/components/markdown/markdown.js";
import { afterEach, expect, test, vi } from "vitest";

interface PlanuMarkdownElement extends HTMLElement {
	content: string;
	updateComplete: Promise<boolean>;
}

interface WaMarkdownElement extends HTMLElement {
	updateComplete: Promise<boolean>;
}

declare global {
	interface Window {
		__planuMarkdownXss?: string;
	}
}

const MARKDOWN_LOADERS = import.meta.glob("./markdown.ts") as Record<
	string,
	() => Promise<unknown>
>;

const UI_RAW_SOURCES = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"], {
	query: "?raw",
	import: "default",
}) as Record<string, () => Promise<string>>;

async function loadMarkdownModule(): Promise<Record<string, unknown> | null> {
	const load = MARKDOWN_LOADERS["./markdown.ts"];
	if (!load) return null;
	return (await load()) as Record<string, unknown>;
}

const isSourceScript = (node: Node): boolean =>
	node instanceof HTMLScriptElement &&
	node.getAttribute("type") === "text/markdown";

async function waitForRender(el: PlanuMarkdownElement): Promise<void> {
	await el.updateComplete;
	const wa = el.shadowRoot?.querySelector<WaMarkdownElement>("wa-markdown");
	if (wa) await wa.updateComplete;
	// Allow wa-markdown's slotchange microtask and any async error events to settle.
	await new Promise((resolve) => setTimeout(resolve, 25));
}

async function mountMarkdown(content: string): Promise<{
	mod: Record<string, unknown> | null;
	el: PlanuMarkdownElement | null;
	wa: WaMarkdownElement | null;
}> {
	const mod = await loadMarkdownModule();
	if (!mod) return { mod: null, el: null, wa: null };
	const el = document.createElement("planu-markdown") as PlanuMarkdownElement;
	el.content = content;
	document.body.append(el);
	await waitForRender(el);
	const wa =
		el.shadowRoot?.querySelector<WaMarkdownElement>("wa-markdown") ?? null;
	return { mod, el, wa };
}

function renderedElements(wa: HTMLElement | null): Element[] {
	if (!wa) return [];
	return [...wa.querySelectorAll("*")].filter((node) => !isSourceScript(node));
}

function renderedText(wa: HTMLElement | null): string {
	if (!wa) return "";
	return [...wa.childNodes]
		.filter((node) => !isSourceScript(node))
		.map((node) => node.textContent ?? "")
		.join("");
}

function eventHandlerAttributes(elements: readonly Element[]): string[] {
	return elements.flatMap((el) =>
		[...el.attributes]
			.filter((attr) => attr.name.toLowerCase().startsWith("on"))
			.map((attr) => `${el.tagName.toLowerCase()}[${attr.name}]`),
	);
}

function attributeValuesMatching(
	elements: readonly Element[],
	pattern: RegExp,
): string[] {
	return elements.flatMap((el) =>
		[...el.attributes]
			.filter((attr) => pattern.test(attr.value))
			.map((attr) => `${el.tagName.toLowerCase()}[${attr.name}=${attr.value}]`),
	);
}

function hasNoopenerNoreferrer(anchor: Element): boolean {
	const tokens = new Set(
		(anchor.getAttribute("rel") ?? "")
			.toLowerCase()
			.split(/\s+/)
			.filter(Boolean),
	);
	return tokens.has("noopener") && tokens.has("noreferrer");
}

afterEach(() => {
	document.body.replaceChildren();
	delete window.__planuMarkdownXss;
	vi.restoreAllMocks();
});

test("renders markdown through wa-markdown and updates when content changes", async () => {
	const { mod, el, wa } = await mountMarkdown(
		[
			"MARKER_INTRO **MARKER_BOLD** *MARKER_ITALIC* `MARKER_CODE`",
			"",
			"- MARKER_ITEM_1",
			"- MARKER_ITEM_2",
		].join("\n"),
	);
	expect(mod).not.toBeNull();
	expect(customElements.get("planu-markdown")).toBeDefined();
	expect(wa).not.toBeNull();

	const strong = wa?.querySelector("strong")?.textContent?.trim();
	const em = wa?.querySelector("em")?.textContent?.trim();
	const code = wa?.querySelector("code")?.textContent?.trim();
	const items = [...(wa?.querySelectorAll("ul li") ?? [])].map((li) =>
		li.textContent?.trim(),
	);
	expect(strong).toBe("MARKER_BOLD");
	expect(em).toBe("MARKER_ITALIC");
	expect(code).toBe("MARKER_CODE");
	expect(items).toEqual(["MARKER_ITEM_1", "MARKER_ITEM_2"]);

	if (el) {
		el.content = "MARKER_UPDATED";
		await waitForRender(el);
	}
	const updatedWa =
		el?.shadowRoot?.querySelector<HTMLElement>("wa-markdown") ?? null;
	expect(renderedText(updatedWa)).toContain("MARKER_UPDATED");
	expect(renderedText(updatedWa)).not.toContain("MARKER_INTRO");
	expect(updatedWa?.querySelector("strong")).toBeNull();

	if (el) {
		el.content = "";
		await waitForRender(el);
	}
	const clearedWa =
		el?.shadowRoot?.querySelector<HTMLElement>("wa-markdown") ?? null;
	expect(renderedText(clearedWa).trim()).toBe("");
});

test("sanitizes all HTML with DOMPurify in marked hooks.postprocess before it reaches the DOM", async () => {
	const fragmentHtmls: string[] = [];
	const original = Range.prototype.createContextualFragment;
	vi.spyOn(Range.prototype, "createContextualFragment").mockImplementation(
		function (this: Range, fragment: string) {
			fragmentHtmls.push(fragment);
			return original.call(this, fragment);
		},
	);

	const { mod, wa } = await mountMarkdown(
		[
			"MARKER_SAFE",
			'<script>window.__planuMarkdownXss = "hook"</script>',
			'<img src="https://example.com/x.png" onerror="window.__planuMarkdownXss = \'hook-img\'">',
			"[MARKER_OK](https://example.com/safe)",
			"[MARKER_BAD](javascript:alert(1))",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const sources = await Promise.all(
		Object.values(UI_RAW_SOURCES).map((load) => load()),
	);
	const importsDomPurify = sources.some((src) =>
		/(?:from\s+|import\s*\(\s*)["']dompurify["']/.test(src),
	);
	expect(importsDomPurify).toBe(true);

	const postprocess = WaMarkdown.getMarked().defaults.hooks?.postprocess;
	expect(typeof postprocess).toBe("function");

	const cleaned = postprocess
		? postprocess(
				'<p>MARKER_POST</p><script>window.__planuMarkdownXss="p"</script>' +
					'<img src="https://example.com/a.png" onerror="window.__planuMarkdownXss=\'i\'">' +
					"<svg onload=\"window.__planuMarkdownXss='s'\"></svg>" +
					'<a href="https://example.com/ok">MARKER_OK</a>' +
					'<a href="javascript:alert(1)">MARKER_JS</a>' +
					'<a href="data:text/html,hi">MARKER_DATA</a>',
			)
		: "";
	const parsed = new DOMParser().parseFromString(cleaned, "text/html").body;
	expect(parsed.textContent).toContain("MARKER_POST");
	expect(parsed.querySelectorAll("script, img, svg")).toHaveLength(0);
	expect(eventHandlerAttributes([...parsed.querySelectorAll("*")])).toEqual([]);
	const postLinks = [...parsed.querySelectorAll("a[href]")];
	expect(postLinks.map((a) => a.getAttribute("href"))).toEqual([
		"https://example.com/ok",
	]);
	expect(postLinks.every(hasNoopenerNoreferrer)).toBe(true);

	expect(fragmentHtmls.length).toBeGreaterThan(0);
	const fragmentDoc = new DOMParser().parseFromString(
		fragmentHtmls.join("\n"),
		"text/html",
	).body;
	const fragmentElements = [...fragmentDoc.querySelectorAll("*")];
	expect(fragmentDoc.querySelectorAll("script, img, svg")).toHaveLength(0);
	expect(eventHandlerAttributes(fragmentElements)).toEqual([]);
	expect(attributeValuesMatching(fragmentElements, /javascript:/i)).toEqual([]);
	const fragmentLinks = [...fragmentDoc.querySelectorAll("a[href]")];
	expect(fragmentLinks.map((a) => a.getAttribute("href"))).toEqual([
		"https://example.com/safe",
	]);
	expect(fragmentLinks.every(hasNoopenerNoreferrer)).toBe(true);
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("allows only http and https links and sets rel noopener noreferrer", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"[MARKER_HTTPS](https://example.com/events?id=1)",
			"[MARKER_HTTP](http://example.com/plain)",
			"[MARKER_FTP](ftp://files.example.com/doc.pdf)",
			"[MARKER_MAILTO](mailto:ana@example.com)",
			"[MARKER_TEL](tel:+34123456789)",
			"[MARKER_PROTO_REL](//evil.example/path)",
			"[MARKER_RELATIVE](/app/admin)",
			"[MARKER_VBS](vbscript:msgbox(1))",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const links = [...(wa?.querySelectorAll("a[href]") ?? [])];
	expect(
		links.map((a) => ({
			href: a.getAttribute("href"),
			text: a.textContent?.trim(),
		})),
	).toEqual([
		{ href: "https://example.com/events?id=1", text: "MARKER_HTTPS" },
		{ href: "http://example.com/plain", text: "MARKER_HTTP" },
	]);
	expect(links.every(hasNoopenerNoreferrer)).toBe(true);
});

test("disallows raw HTML and images in Markdown and HTML syntax", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"**MARKER_MD_BOLD**",
			"",
			"<div>MARKER_DIV</div>",
			"",
			'<span class="custom">MARKER_SPAN</span> <b>MARKER_B</b> <strong>MARKER_RAW_STRONG</strong>',
			"",
			'<a href="https://example.com/raw">MARKER_RAW_LINK</a>',
			"",
			'<iframe src="https://example.com/frame"></iframe>',
			"",
			'<form><input type="text" value="MARKER_INPUT"></form>',
			"",
			"<style>p { display: none; }</style>",
			"",
			"![MARKER_MD_IMG](https://example.com/pic.png)",
			"",
			"![MARKER_REF_IMG][pic]",
			"",
			"[![MARKER_BADGE](https://example.com/badge.png)](https://example.com/after-badge)",
			"",
			'<img src="https://example.com/raw.png" alt="MARKER_RAW_IMG">',
			"",
			'<picture><source srcset="https://example.com/a.webp"><img src="https://example.com/a.png"></picture>',
			"",
			"[pic]: https://example.com/ref.png",
		].join("\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const forbidden = wa?.querySelectorAll(
		"div, span, b, iframe, form, input, style, img, picture, source, svg",
	);
	expect([...(forbidden ?? [])]).toHaveLength(0);
	expect(wa?.querySelector('a[href="https://example.com/raw"]')).toBeNull();
	const strongs = [...(wa?.querySelectorAll("strong") ?? [])].map((el) =>
		el.textContent?.trim(),
	);
	expect(strongs).toEqual(["MARKER_MD_BOLD"]);
});

test("blocks script tag attacks without executing code", async () => {
	const { mod, el, wa } = await mountMarkdown(
		[
			"MARKER_SCRIPT_SAFE",
			'<script>window.__planuMarkdownXss = "script"</script>',
			'<SCRIPT>window.__planuMarkdownXss = "upper"</SCRIPT>',
			'<script src="https://evil.example/xss.js"></script>',
			'<scr<script>ipt>window.__planuMarkdownXss = "nested"</scr</script>ipt>',
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const allScripts = [...(el?.shadowRoot?.querySelectorAll("script") ?? [])];
	const nonMarkdownScripts = allScripts.filter((s) => !isSourceScript(s));
	const scriptsWithSrc = allScripts.filter((s) => s.hasAttribute("src"));
	expect(nonMarkdownScripts).toHaveLength(0);
	expect(scriptsWithSrc).toHaveLength(0);
	expect(renderedText(wa)).toContain("MARKER_SCRIPT_SAFE");
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("blocks onerror event handler attacks", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"MARKER_ONERROR_SAFE",
			'<img src="x" onerror="window.__planuMarkdownXss = \'img\'">',
			"<img src=1 onerror=window.__planuMarkdownXss='unquoted'>",
			'<audio src="x" onerror="window.__planuMarkdownXss = \'audio\'"></audio>',
			"<video><source onerror=\"window.__planuMarkdownXss = 'video'\"></video>",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const elements = renderedElements(wa);
	expect(wa?.querySelectorAll("img, audio, video, source")).toHaveLength(0);
	expect(eventHandlerAttributes(elements)).toEqual([]);
	expect(renderedText(wa)).toContain("MARKER_ONERROR_SAFE");
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("blocks svg onload attacks", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"MARKER_SVG_SAFE",
			"<svg onload=\"window.__planuMarkdownXss = 'svg'\"></svg>",
			"<svg/onload=window.__planuMarkdownXss='slash'>",
			"<svg><g onload=\"window.__planuMarkdownXss = 'g'\"></g></svg>",
			'<svg><script>window.__planuMarkdownXss = "svg-script"</script></svg>',
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const elements = renderedElements(wa);
	expect(wa?.querySelectorAll("svg")).toHaveLength(0);
	expect(eventHandlerAttributes(elements)).toEqual([]);
	expect(renderedText(wa)).toContain("MARKER_SVG_SAFE");
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("blocks closing script tag breakout attacks", async () => {
	const { mod, el, wa } = await mountMarkdown(
		[
			'MARKER_BEFORE </script><script>window.__planuMarkdownXss = "close"</script> MARKER_AFTER',
			'</script><img src="x" onerror="window.__planuMarkdownXss = \'close-img\'">',
			"</SCRIPT><svg onload=\"window.__planuMarkdownXss = 'close-svg'\"></svg>",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const initialScripts = [
		...(el?.shadowRoot?.querySelectorAll("script") ?? []),
	];
	expect(initialScripts.filter((s) => !isSourceScript(s))).toHaveLength(0);
	expect(wa?.querySelectorAll("img, svg")).toHaveLength(0);
	expect(eventHandlerAttributes(renderedElements(wa))).toEqual([]);
	expect(renderedText(wa)).toContain("MARKER_BEFORE");
	expect(renderedText(wa)).toContain("MARKER_AFTER");
	expect(window.__planuMarkdownXss).toBeUndefined();

	if (el) {
		el.content =
			'MARKER_REUPDATE </script><script>window.__planuMarkdownXss = "close-update"</script>';
		await waitForRender(el);
	}
	const updatedScripts = [
		...(el?.shadowRoot?.querySelectorAll("script") ?? []),
	];
	const updatedWa =
		el?.shadowRoot?.querySelector<HTMLElement>("wa-markdown") ?? null;
	expect(updatedScripts.filter((s) => !isSourceScript(s))).toHaveLength(0);
	expect(renderedText(updatedWa)).toContain("MARKER_REUPDATE");
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("blocks javascript: URI attacks including mixed case and HTML entities", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"[MARKER_JS_PLAIN](javascript:window.__planuMarkdownXss='js1')",
			"[MARKER_JS_CASE](JaVaScRiPt:window.__planuMarkdownXss='js2')",
			"[MARKER_JS_SPACE](  javascript:window.__planuMarkdownXss='js3')",
			"[MARKER_JS_DEC](&#106;avascript:window.__planuMarkdownXss='js4')",
			"[MARKER_JS_HEX](&#x6A;avascript:window.__planuMarkdownXss='js5')",
			"[MARKER_JS_REF][jsref]",
			"<a href=\"javascript:window.__planuMarkdownXss='js-raw'\">MARKER_JS_RAW</a>",
			"[jsref]: javascript:window.__planuMarkdownXss='js6'",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const elements = renderedElements(wa);
	expect(wa?.querySelectorAll("a[href]")).toHaveLength(0);
	expect(attributeValuesMatching(elements, /javascript:/i)).toEqual([]);
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("blocks data: URI attacks in links, images and embedded tags", async () => {
	const { mod, wa } = await mountMarkdown(
		[
			"[MARKER_DATA_HTML](data:text/html,<script>window.__planuMarkdownXss='data1'</script>)",
			"[MARKER_DATA_B64](data:text/html;base64,PHNjcmlwdD53aW5kb3cuX19wbGFudVhzcz0nZGF0YTInPC9zY3JpcHQ+)",
			"[MARKER_DATA_CASE](DaTa:text/html,MARKER_DATA)",
			"![MARKER_DATA_IMG](data:image/svg+xml,<svg onload=window.__planuMarkdownXss='data-img'></svg>)",
			'<a href="data:text/html,hi">MARKER_DATA_RAW</a>',
			"<object data=\"data:text/html,<script>window.__planuMarkdownXss='data-obj'</script>\"></object>",
		].join("\n\n"),
	);
	expect(mod).not.toBeNull();
	expect(wa).not.toBeNull();

	const elements = renderedElements(wa);
	expect(wa?.querySelectorAll("a[href]")).toHaveLength(0);
	expect(wa?.querySelectorAll("img, svg, object, iframe")).toHaveLength(0);
	expect(attributeValuesMatching(elements, /data:/i)).toEqual([]);
	expect(window.__planuMarkdownXss).toBeUndefined();
});
