import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { accessibilityPage, privacyPage, termsPage } from "./legal.js";

function serializeValue(value: unknown): string {
	if (
		value === null ||
		value === undefined ||
		typeof value === "symbol" ||
		typeof value === "boolean"
	) {
		return "";
	}
	if (typeof value === "string" || typeof value === "number") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(serializeValue).join("");
	}
	if (
		typeof value === "object" &&
		"strings" in value &&
		"values" in value &&
		Array.isArray((value as TemplateResult).strings) &&
		Array.isArray((value as TemplateResult).values)
	) {
		return serializeTemplate(value as TemplateResult);
	}
	return "";
}

function serializeTemplate(template: TemplateResult): string {
	let out = "";
	for (let i = 0; i < template.strings.length; i++) {
		out += template.strings[i] ?? "";
		if (i < template.values.length) {
			out += serializeValue(template.values[i]);
		}
	}
	return out;
}

function parseDocument(template: TemplateResult): Document {
	return new DOMParser().parseFromString(
		serializeTemplate(template),
		"text/html",
	);
}

function mount(template: TemplateResult): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

/**
 * Extracts the text from an h2 heading up to (but excluding) the next h2
 * within the legal page prose container.
 */
function sectionText(host: HTMLElement, heading: string): string {
	const prose = host.querySelector(".wa-prose");
	if (!prose) return "";

	const children = Array.from(prose.children);
	const start = children.findIndex(
		(el) => el.tagName === "H2" && el.textContent?.trim() === heading,
	);
	if (start === -1) return "";

	const parts: string[] = [];
	for (let i = start + 1; i < children.length; i++) {
		const el = children[i];
		if (!el || el.tagName === "H2") break;
		parts.push(el.textContent ?? "");
	}
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

function mainText(host: HTMLElement): string {
	return (host.querySelector("main")?.textContent ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

describe("privacy policy (HU-1034)", () => {
	it("shows the 31 December 2026 last-updated date", () => {
		const text = mainText(mount(privacyPage()));

		expect(text).toContain("Last updated: 31 December 2026");
	});

	it("declares the device push token in the Notifications section", () => {
		const text = sectionText(mount(privacyPage()), "Push notifications");

		expect(text).toMatch(/\btoken\b/i);
	});

	it("declares per-event alert settings in the Notifications section", () => {
		const text = sectionText(mount(privacyPage()), "Push notifications");

		expect(text).toMatch(
			/per[- ]event|\breminders?\b|\bevent\s+(?:alerts?|reminders?)\b|\b(?:alerts?|reminders?|notifications?)\b[^.]{0,40}\b(?:each|individual)\s+event\b/i,
		);
	});

	it("declares the time zone in the Notifications section", () => {
		const text = sectionText(mount(privacyPage()), "Push notifications");

		expect(text).toMatch(/time\s*zone/i);
	});

	it("names Google (Firebase Cloud Messaging) as delivering notifications", () => {
		const text = sectionText(mount(privacyPage()), "Push notifications");

		expect(text).toMatch(/\bgoogle\b|firebase cloud messaging|\bfcm\b/i);
	});

	it("states that the new notification data is removed when the account is deleted", () => {
		const host = mount(privacyPage());
		const notifications = sectionText(host, "Push notifications");
		const deleting = sectionText(host, "Deleting your data");

		const removedInNotifications =
			/(?:token|time\s*zone|per[- ]event|reminder)[\s\S]{0,300}(?:removed|deleted|erased)[\s\S]{0,80}(?:account|it\b)|(?:delete(?:d|ing)? (?:your )?account|account deletion)[\s\S]{0,200}(?:token|time\s*zone|per[- ]event|reminder)/i.test(
				notifications,
			);
		const removedInDeletionSection =
			/(?:device|push|fcm)\s+tokens?|time\s*zone|per[- ]event|\breminders?\b|\bnotifications?\b/i.test(
				deleting,
			);

		expect(removedInNotifications || removedInDeletionSection).toBe(true);
	});

	it("states the minimum age of 14", () => {
		const text = mainText(mount(privacyPage()));

		expect(text).toMatch(
			/\b(?:at least|minimum(?:\s+age)?(?:\s*(?:is|of|:))?|aged?|from|under|over)\s+14\b|\b14\s*(?:years?(?:\s+old|\s+of\s+age)?|or older)\b/i,
		);
	});

	it("lists invitations, plans about to end or start, and changed or cancelled shared plans in Notifications", () => {
		const text = sectionText(mount(privacyPage()), "Push notifications");

		expect(text).toContain(
			"We send invitations, plans about to end or start, and shared plans that change or are cancelled.",
		);
		expect(text).not.toContain(
			"Only invitation notifications are sent for now.",
		);
	});
});

describe("terms of service (HU-1034)", () => {
	it("shows the 26 December 2026 last-updated date", () => {
		const text = mainText(mount(termsPage()));

		expect(text).toContain("Last updated: 26 December 2026");
	});

	it("states the minimum age of 14", () => {
		const text = mainText(mount(termsPage()));

		expect(text).toMatch(
			/\b(?:at least|minimum(?:\s+age)?(?:\s*(?:is|of|:))?|aged?|from|under|over)\s+14\b|\b14\s*(?:years?(?:\s+old|\s+of\s+age)?|or older)\b/i,
		);
	});
});

describe("legal pages document theme and metadata (HU-1451)", () => {
	const pages: Array<[string, () => TemplateResult]> = [
		["privacy", privacyPage],
		["terms", termsPage],
		["accessibility", accessibilityPage],
	];

	it.each(pages)(
		"%s page uses wa-auto instead of wa-light on <html>",
		(_name, renderPage) => {
			const doc = parseDocument(renderPage());
			const classes = doc.documentElement.classList;

			expect(classes.contains("wa-auto")).toBe(true);
			expect(classes.contains("wa-light")).toBe(false);
			expect(classes.contains("wa-dark")).toBe(false);
			expect(classes.contains("wa-theme-planu")).toBe(true);
			expect(classes.contains("wa-palette-default")).toBe(true);
		},
	);

	it.each(pages)(
		"%s page declares color-scheme light dark in <head>",
		(_name, renderPage) => {
			const doc = parseDocument(renderPage());
			const meta = doc.head.querySelector('meta[name="color-scheme"]');

			expect(meta).not.toBeNull();
			expect(meta?.getAttribute("content")?.trim()).toBe("light dark");
		},
	);

	it.each(pages)(
		"%s page adds no JavaScript <script> elements",
		(_name, renderPage) => {
			const doc = parseDocument(renderPage());

			expect(doc.querySelectorAll("script")).toHaveLength(0);
		},
	);

	it.each(pages)(
		"%s page places dark theme-color before default if theme-color is declared",
		(_name, renderPage) => {
			const doc = parseDocument(renderPage());
			const metas = Array.from(
				doc.head.querySelectorAll('meta[name="theme-color"]'),
			);

			if (metas.length > 0) {
				const darkIndex = metas.findIndex(
					(meta) =>
						meta.getAttribute("media") === "(prefers-color-scheme: dark)",
				);
				expect(darkIndex).toBe(0);
				expect(metas[darkIndex]?.getAttribute("content")?.trim()).toBeTruthy();
			} else {
				expect(metas).toHaveLength(0);
			}
		},
	);
});
