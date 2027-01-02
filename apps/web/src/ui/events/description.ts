import { html } from "lit";
import { linkify } from "../../domain/linkify.js";
import { loadDialog } from "../load-dialog.js";

/** Marked and DOMPurify load when there is first a description to show. */
const loadMarkdown = loadDialog(() => import("../markdown.js"));

/** An event's description as Markdown; linked text until the chunk arrives. */
export function renderDescription(description: string) {
	void loadMarkdown();
	return html`<div class="description"><planu-markdown .content=${description}>${linkify(
		description,
	).map(({ text, href }) =>
		href
			? html`<a href=${href} target="_blank" rel="noopener noreferrer">${text}</a>`
			: text,
	)}</planu-markdown></div>`;
}
