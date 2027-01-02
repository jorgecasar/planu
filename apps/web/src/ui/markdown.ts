import WaMarkdown from "@awesome.me/webawesome/dist/components/markdown/markdown.js";
import DOMPurify from "dompurify";
import { css, LitElement, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";

import { webAwesomeStyles } from "./styles/web-awesome";

// Only what Markdown itself produces; images and embedded content are left out.
const ALLOWED_TAGS =
	"p br hr h1 h2 h3 h4 h5 h6 strong em del code pre blockquote ul ol li a table thead tbody tr th td".split(
		" ",
	);
const ALLOWED_ATTR = ["href", "title", "start", "align"];
const WEB_URL = /^https?:\/\//i;

// Own instance, so the link hook does not leak into other DOMPurify users.
const purifier = DOMPurify(window);
purifier.addHook("afterSanitizeAttributes", (node) => {
	if (node.tagName !== "A") return;
	if (!WEB_URL.test(node.getAttribute("href") ?? "")) {
		node.removeAttribute("href");
	} else {
		// A link in a description must not replace the app.
		node.setAttribute("target", "_blank");
	}
	node.setAttribute("rel", "noopener noreferrer");
});

const sanitize = (html: string): string =>
	purifier.sanitize(html, {
		ALLOWED_TAGS,
		ALLOWED_ATTR,
		ALLOW_ARIA_ATTR: false,
		ALLOW_DATA_ATTR: false,
	});

const escapeHtml = (text: string): string =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** Raw HTML is shown as written, never parsed. */
const htmlAsText = (html: string, block = false): string =>
	block
		? `<p>${escapeHtml(html.trimEnd()).replaceAll("\n", "<br>")}</p>`
		: escapeHtml(html);

// The Marked instance is shared by every <wa-markdown> in the application.
WaMarkdown.getMarked().use({
	// Descriptions written as plain text keep their line breaks.
	breaks: true,
	renderer: {
		html: htmlAsText,
		image: (_href, _title, alt) => alt,
	},
	hooks: { postprocess: sanitize },
});

/** Renders untrusted Markdown: raw HTML as text, no images, only http(s) links. */
@customElement("planu-markdown")
export class PlanuMarkdown extends LitElement {
	static override styles = [
		webAwesomeStyles,
		css`
			:host {
				display: block;
				overflow-wrap: anywhere;
			}

			/* Above a clickable card's stretched layer, so links stay clickable. */
			a {
				position: relative;
				z-index: 1;
			}
		`,
	];

	@property() content = "";

	// Built by hand: <wa-markdown> deletes every child but its source script,
	// Lit's markers included.
	private readonly source = Object.assign(document.createElement("script"), {
		type: "text/markdown",
	});
	private readonly viewer = document.createElement("wa-markdown");

	constructor() {
		super();
		this.viewer.append(this.source);
	}

	override render() {
		return this.viewer;
	}

	protected override willUpdate(changed: PropertyValues<this>) {
		if (!changed.has("content")) return;
		// textContent is never parsed as HTML, so "</script>" cannot break out.
		this.source.textContent = this.content;
		// The first render comes from <wa-markdown>'s own slotchange.
		if (this.hasUpdated) this.viewer.renderMarkdown();
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-markdown": PlanuMarkdown;
	}
}
