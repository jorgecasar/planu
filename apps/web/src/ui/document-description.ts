import { msg } from "@lit/localize";

/**
 * Replaces the static `<meta name="description">` of app.html with the text
 * in the interface language. The HTML file is static and cannot use `msg()`,
 * so it ships the English text and this runs once the locale is set. It
 * uses the same source string as the landing's description, so it shares
 * its translation without importing the landing into the startup chunk.
 */
export function localizeDocumentDescription(doc: Document = document): void {
	const meta = doc.head.querySelector<HTMLMetaElement>(
		'meta[name="description"]',
	);
	if (!meta) return;
	meta.content = msg(
		"Create, search and filter events with title, description, location, dates and cover image. Private by default — only you can see yours.",
	);
}
