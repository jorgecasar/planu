import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

interface MarkdownHost extends HTMLElement {
	content: string;
	updateComplete: Promise<boolean>;
}

interface WaMarkdownHost extends HTMLElement {
	updateComplete: Promise<boolean>;
}

declare global {
	interface Window {
		__planuMarkdownXss?: string;
	}
}

const makeEvent = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Concierto de verano",
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: "u1",
	memberIds: ["u1"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
	...overrides,
});

const isSourceScript = (node: Node): boolean =>
	node instanceof HTMLScriptElement &&
	node.getAttribute("type") === "text/markdown";

async function mount(stored: StoredEvent): Promise<PlanuEventPage> {
	const el = document.createElement("planu-event-page");
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

async function waitForMarkdown(
	el: PlanuEventPage,
	timeoutMs = 1000,
): Promise<{ md: MarkdownHost | null; wa: WaMarkdownHost | null }> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		await el.updateComplete;
		const md = el.shadowRoot?.querySelector<MarkdownHost>("planu-markdown");
		if (md && customElements.get("planu-markdown")) {
			await md.updateComplete;
			const wa =
				md.shadowRoot?.querySelector<WaMarkdownHost>("wa-markdown") ?? null;
			if (wa) {
				await wa.updateComplete;
				await new Promise((resolve) => setTimeout(resolve, 25));
				return { md, wa };
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return {
		md: el.shadowRoot?.querySelector<MarkdownHost>("planu-markdown") ?? null,
		wa: null,
	};
}

function renderedText(wa: HTMLElement | null): string {
	if (!wa) return "";
	return [...wa.childNodes]
		.filter((node) => !isSourceScript(node))
		.map((node) => node.textContent ?? "")
		.join("");
}

function renderedElements(wa: HTMLElement | null): Element[] {
	if (!wa) return [];
	return [...wa.querySelectorAll("*")].filter((node) => !isSourceScript(node));
}

function eventHandlerAttrs(elements: readonly Element[]): string[] {
	return elements.flatMap((el) =>
		[...el.attributes]
			.filter((attr) => attr.name.toLowerCase().startsWith("on"))
			.map((attr) => `${el.tagName.toLowerCase()}[${attr.name}]`),
	);
}

function hasSafeRel(anchor: Element): boolean {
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
});

test("sin descripción no carga ni renderiza planu-markdown", async () => {
	const el = await mount(makeEvent({ description: "" }));
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(el.shadowRoot?.querySelector("planu-markdown")).toBeNull();
	expect(customElements.get("planu-markdown")).toBeUndefined();
});

test("muestra la descripción como markdown y actualiza o limpia al cambiar el evento", async () => {
	const el = await mount(
		makeEvent({
			description: [
				"MARKER_INTRO **MARKER_BOLD** *MARKER_ITALIC* `MARKER_CODE`",
				"",
				"- MARKER_ITEM_1",
				"- MARKER_ITEM_2",
			].join("\n"),
		}),
	);

	const { md, wa } = await waitForMarkdown(el);
	expect(customElements.get("planu-markdown")).toBeDefined();
	expect(md).not.toBeNull();
	expect(wa).not.toBeNull();
	expect(wa?.querySelector("strong")?.textContent?.trim()).toBe("MARKER_BOLD");
	expect(wa?.querySelector("em")?.textContent?.trim()).toBe("MARKER_ITALIC");
	expect(wa?.querySelector("code")?.textContent?.trim()).toBe("MARKER_CODE");
	expect(
		[...(wa?.querySelectorAll("ul li") ?? [])].map((li) =>
			li.textContent?.trim(),
		),
	).toEqual(["MARKER_ITEM_1", "MARKER_ITEM_2"]);

	el.event = makeEvent({ description: "MARKER_UPDATED" });
	const updated = await waitForMarkdown(el);
	expect(renderedText(updated.wa)).toContain("MARKER_UPDATED");
	expect(renderedText(updated.wa)).not.toContain("MARKER_INTRO");
	expect(updated.wa?.querySelector("strong")).toBeNull();

	el.event = makeEvent({ description: "" });
	await el.updateComplete;
	expect(el.shadowRoot?.querySelector("planu-markdown")).toBeNull();
});

test("sanitiza HTML peligroso y permite solo enlaces http(s) con rel seguro", async () => {
	const el = await mount(
		makeEvent({
			description: [
				"[MARKER_HTTPS](https://example.com/tickets)",
				"[MARKER_HTTP](http://example.com/info)",
				"[MARKER_JS](javascript:window.__planuMarkdownXss='js')",
				"[MARKER_DATA](data:text/html,MARKER_DATA)",
				'<script>window.__planuMarkdownXss="script"</script>',
				'<img src="x" onerror="window.__planuMarkdownXss=\'img\'">',
				"<svg onload=\"window.__planuMarkdownXss='svg'\"></svg>",
				"<b>MARKER_RAW_B</b>",
			].join("\n\n"),
		}),
	);

	const { md, wa } = await waitForMarkdown(el);
	expect(md).not.toBeNull();
	expect(wa).not.toBeNull();

	const elements = renderedElements(wa);
	const scripts = [
		...(md?.shadowRoot?.querySelectorAll("script") ?? []),
	].filter((s) => !isSourceScript(s));
	const links = [...(wa?.querySelectorAll("a[href]") ?? [])];

	expect(scripts).toHaveLength(0);
	expect(wa?.querySelectorAll("img, svg, iframe, b")).toHaveLength(0);
	expect(eventHandlerAttrs(elements)).toEqual([]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"https://example.com/tickets",
		"http://example.com/info",
	]);
	expect(links.every(hasSafeRel)).toBe(true);
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("carga planu-markdown al pasar de descripción vacía a no vacía", async () => {
	const el = await mount(makeEvent({ description: "" }));
	expect(el.shadowRoot?.querySelector("planu-markdown")).toBeNull();

	el.event = makeEvent({ description: "**MARKER_LATER**" });
	const { md, wa } = await waitForMarkdown(el);
	expect(md).not.toBeNull();
	expect(wa?.querySelector("strong")?.textContent?.trim()).toBe("MARKER_LATER");
});
