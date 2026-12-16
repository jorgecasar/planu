import { afterEach, expect, test } from "vitest";
import { localizeDocumentDescription } from "./document-description.js";

const EXPECTED =
	"Create, search and filter events with title, description, location, dates and cover image. Private by default — only you can see yours.";

afterEach(() => {
	document.head.replaceChildren();
});

test("rewrites the existing meta description with the localized text", () => {
	const meta = document.createElement("meta");
	meta.name = "description";
	meta.content = "stale";
	document.head.append(meta);

	localizeDocumentDescription(document);

	expect(meta.content).toBe(EXPECTED);
	expect(
		document.head.querySelectorAll('meta[name="description"]'),
	).toHaveLength(1);
});

test("does nothing when the page has no meta description", () => {
	localizeDocumentDescription(document);

	expect(document.head.querySelector('meta[name="description"]')).toBeNull();
});
