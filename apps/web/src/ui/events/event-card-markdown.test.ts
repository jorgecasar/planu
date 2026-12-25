import { afterEach, expect, test } from "vitest";
import type { StoredEvent } from "../../domain/event.js";
import "./event-card.js";
import type { PlanuEventCard } from "./event-card.js";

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

async function mount(
	stored: StoredEvent,
	compact = false,
): Promise<PlanuEventCard> {
	const el = document.createElement("planu-event-card") as PlanuEventCard;
	el.compact = compact;
	el.event = stored;
	(el as unknown as { user: unknown }).user = { uid: "u1" };
	document.body.append(el);
	await el.updateComplete;
	return el;
}

async function waitForMarkdown(
	el: PlanuEventCard,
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

function deepElementFromPoint(x: number, y: number): Element | null {
	let current = document.elementFromPoint(x, y);
	while (current?.shadowRoot) {
		const inner = current.shadowRoot.elementFromPoint(x, y);
		if (!inner || inner === current) break;
		current = inner;
	}
	return current;
}

function findTextRect(wa: HTMLElement | null, marker: string): DOMRect | null {
	if (!wa) return null;
	const walker = document.createTreeWalker(wa, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		const text = node.textContent ?? "";
		const index = text.indexOf(marker);
		if (index === -1 || node.parentElement?.closest("a")) continue;
		const range = document.createRange();
		range.setStart(node, index);
		range.setEnd(node, index + marker.length);
		return range.getBoundingClientRect();
	}
	return null;
}

async function measureDescriptionHeight(
	description: string,
): Promise<{ rendered: boolean; height: number }> {
	const el = await mount(makeEvent({ description }));
	el.style.inlineSize = "20rem";
	const { md, wa } = await waitForMarkdown(el);
	const boxEl = el.shadowRoot?.querySelector(".description") ?? md;
	const height = boxEl?.getBoundingClientRect().height ?? 0;
	el.remove();
	return { rendered: Boolean(md && wa), height };
}

afterEach(() => {
	document.body.replaceChildren();
	delete window.__planuMarkdownXss;
});

test("sin descripción o en modo compacto no carga ni renderiza planu-markdown", async () => {
	const empty = await mount(makeEvent({ description: "" }));
	const compact = await mount(
		makeEvent({ description: "**MARKER_COMPACT**" }),
		true,
	);
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(empty.shadowRoot?.querySelector("planu-markdown")).toBeNull();
	expect(compact.shadowRoot?.querySelector("planu-markdown")).toBeNull();
	expect(customElements.get("planu-markdown")).toBeUndefined();
});

test("muestra la descripción como markdown sanitizado con enlaces seguros", async () => {
	const el = await mount(
		makeEvent({
			description: [
				"**MARKER_BOLD** *MARKER_ITALIC*",
				"[MARKER_HTTPS](https://example.com/tickets)",
				"[MARKER_JS](javascript:window.__planuMarkdownXss='js')",
				"<b>MARKER_RAW_B</b>",
				'<script>window.__planuMarkdownXss="script"</script>',
				'<img src="x" onerror="window.__planuMarkdownXss=\'img\'">',
				"<svg onload=\"window.__planuMarkdownXss='svg'\"></svg>",
			].join("\n\n"),
		}),
	);

	const { md, wa } = await waitForMarkdown(el);
	expect(customElements.get("planu-markdown")).toBeDefined();
	expect(md).not.toBeNull();
	expect(wa).not.toBeNull();

	const scripts = [
		...(md?.shadowRoot?.querySelectorAll("script") ?? []),
	].filter((s) => !isSourceScript(s));
	const links = [...(wa?.querySelectorAll("a[href]") ?? [])];

	expect(wa?.querySelector("strong")?.textContent?.trim()).toBe("MARKER_BOLD");
	expect(wa?.querySelector("em")?.textContent?.trim()).toBe("MARKER_ITALIC");
	expect(scripts).toHaveLength(0);
	expect(wa?.querySelectorAll("img, svg, iframe, b")).toHaveLength(0);
	expect(eventHandlerAttrs(renderedElements(wa))).toEqual([]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"https://example.com/tickets",
	]);
	expect(links.every(hasSafeRel)).toBe(true);
	expect(window.__planuMarkdownXss).toBeUndefined();
});

test("conserva el recorte a dos líneas con markdown largo y con varios párrafos", async () => {
	const one = await measureDescriptionHeight("MARKER_SHORT");
	const long = await measureDescriptionHeight(
		`**MARKER_LONG** ${"Una descripción larga. ".repeat(40)}`,
	);
	const multi = await measureDescriptionHeight(
		"MARKER_P1\n\nMARKER_P2\n\nMARKER_P3\n\nMARKER_P4\n\nMARKER_P5",
	);

	expect([one.rendered, long.rendered, multi.rendered]).toEqual([
		true,
		true,
		true,
	]);
	expect(one.height).toBeGreaterThan(0);
	expect(long.height).toBeGreaterThan(one.height);
	expect(long.height).toBeLessThanOrEqual(2 * one.height + 1);
	expect(multi.height).toBeLessThanOrEqual(2 * one.height + 1);
});

test("sigue abriendo el evento al pulsar fuera de un enlace de la descripción", async () => {
	const el = await mount(
		makeEvent({
			description:
				"MARKER_OUTSIDE_TEXT [MARKER_LINK](https://example.com/tickets)",
		}),
	);
	const { md, wa } = await waitForMarkdown(el);
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);

	const rect = findTextRect(wa, "MARKER_OUTSIDE_TEXT");
	expect(md).not.toBeNull();
	expect(rect).not.toBeNull();

	const hit = rect
		? deepElementFromPoint(
				rect.left + rect.width / 2,
				rect.top + rect.height / 2,
			)
		: null;
	hit?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);

	expect(navigations).toEqual([{ path: "/app/events/e1" }]);
});

test("pulsar un enlace de la descripción activa el enlace sin abrir el evento", async () => {
	const el = await mount(
		makeEvent({
			description: "MARKER_BEFORE [MARKER_LINK](https://example.com/tickets)",
		}),
	);
	const { md, wa } = await waitForMarkdown(el);
	const navigations: unknown[] = [];
	el.addEventListener("planu-navigate", (e) =>
		navigations.push((e as CustomEvent).detail),
	);

	const link = wa?.querySelector<HTMLAnchorElement>("a[href]") ?? null;
	let linkClicks = 0;
	link?.addEventListener("click", (e) => {
		e.preventDefault();
		linkClicks += 1;
	});

	const rect = link?.getBoundingClientRect() ?? null;
	expect(md).not.toBeNull();
	expect(link).not.toBeNull();

	const hit = rect
		? deepElementFromPoint(
				rect.left + rect.width / 2,
				rect.top + rect.height / 2,
			)
		: null;
	expect(hit && link?.contains(hit)).toBe(true);
	hit?.dispatchEvent(
		new MouseEvent("click", {
			bubbles: true,
			composed: true,
			cancelable: true,
		}),
	);

	expect(linkClicks).toBe(1);
	expect(navigations).toEqual([]);
});
