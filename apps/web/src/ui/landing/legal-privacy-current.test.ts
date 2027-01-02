import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { cookiesNotice, privacyPage } from "./legal.js";

function mount(template: TemplateResult): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

function headingTexts(host: HTMLElement): string[] {
	const prose = host.querySelector(".wa-prose");
	if (!prose) return [];
	return Array.from(prose.children)
		.filter((el) => el.tagName === "H2")
		.map((el) => el.textContent?.trim() ?? "");
}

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

function sectionTextMatching(
	host: HTMLElement,
	headingPattern: RegExp,
): string {
	const prose = host.querySelector(".wa-prose");
	if (!prose) return "";
	const children = Array.from(prose.children);
	const start = children.findIndex(
		(el) =>
			el.tagName === "H2" && headingPattern.test(el.textContent?.trim() ?? ""),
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

describe("privacy policy current wording (HU-1353)", () => {
	it('places a "Username" section right after "Your account" explaining the 90-day lock', () => {
		const host = mount(privacyPage());
		const headings = headingTexts(host);
		const accountIndex = headings.indexOf("Your account");

		expect(accountIndex).toBeGreaterThanOrEqual(0);
		expect(headings[accountIndex + 1]).toBe("Username");

		const text = sectionText(host, "Username").toLowerCase();
		expect(text).toMatch(/invite/);
		expect(text).toMatch(/email/);
		expect(text).toMatch(/90\s*days/);
	});

	it('places a "Sharing with a link" section right after "Sharing an event" with preview, expiry and revocation details', () => {
		const host = mount(privacyPage());
		const headings = headingTexts(host);
		const sharingIndex = headings.indexOf("Sharing an event");

		expect(sharingIndex).toBeGreaterThanOrEqual(0);
		expect(headings[sharingIndex + 1]).toBe("Sharing with a link");

		const text = sectionText(host, "Sharing with a link").toLowerCase();
		expect(text).toMatch(/title/);
		expect(text).toMatch(/dates?/);
		expect(text).toMatch(/name/);
		expect(text).toMatch(/30\s*days/);
		expect(text).toMatch(/revok|cancel/);
	});

	it('adds pasted page address fetching and suggested links to "AI-assisted event creation" without removing existing content', () => {
		const text = sectionText(
			mount(privacyPage()),
			"AI-assisted event creation",
		).toLowerCase();

		expect(text).toContain("chrome's built-in model");
		expect(text).toContain("vertex ai");
		expect(text).toMatch(/address|url/);
		expect(text).toMatch(/server/);
		expect(text).toMatch(/abuse/);
		expect(text).toMatch(/suggest/);
		// Not published: suggestions expire 30 days after the plan ends, not
		// 30 days after they are saved.
		expect(text).not.toMatch(/30\s*days/);
	});

	it("adds a section about in-browser assistants compatible with WebMCP", () => {
		const text = sectionTextMatching(
			mount(privacyPage()),
			/assistant|webmcp/i,
		).toLowerCase();

		expect(text).toMatch(/webmcp/);
		expect(text).toMatch(/search/);
		expect(text).toMatch(/create/);
		expect(text).toMatch(/private/);
	});

	it("adds a section about abuse protection and technical logs (reCAPTCHA and 30-day logs)", () => {
		const text = sectionTextMatching(
			mount(privacyPage()),
			/abuse|technical logs/i,
		).toLowerCase();

		expect(text).toMatch(/recaptcha/);
		expect(text).toMatch(/\bip\b/);
		expect(text).toMatch(/cookies?/);
		expect(text).toMatch(/google cloud/);
		expect(text).toMatch(/30\s*days/);
	});

	it("adds a section about what is stored on your device for offline use", () => {
		const text = sectionTextMatching(
			mount(privacyPage()),
			/device/i,
		).toLowerCase();

		expect(text).toMatch(/offline/);
		expect(text).toMatch(/browser/);
		expect(text).toMatch(/cover/);
		expect(text).toMatch(/sign(?:ing)? out|log(?:ging)? out/);
	});

	it("adds a section about who administers planu", () => {
		const text = sectionTextMatching(
			mount(privacyPage()),
			/administer/i,
		).toLowerCase();

		expect(text).toMatch(/email/);
		expect(text).toMatch(/name/);
		expect(text).toMatch(/cloud/);
		expect(text).toMatch(/last\s+(?:access|sign[- ]?in|login|seen)/);
		// Not published: scripts/set-premium.js changes the access without
		// recording it.
		expect(text).not.toMatch(/recorded|noted|audit/);
	});

	it("updates the cookie notice to mention offline storage and Google reCAPTCHA", () => {
		const host = mount(cookiesNotice());
		const text = (host.querySelector(".cookie-notice")?.textContent ?? "")
			.replace(/\s+/g, " ")
			.trim()
			.toLowerCase();

		expect(text).toMatch(/session/);
		expect(text).toMatch(/privacy/);
		expect(text).toMatch(/offline/);
		expect(text).toMatch(/recaptcha/);
		expect(text).toMatch(/firebase analytics/);
	});

	it("updates the privacy policy last-updated date past 31 December 2026", () => {
		const headerText = (
			mount(privacyPage()).querySelector(".legal-header")?.textContent ?? ""
		)
			.replace(/\s+/g, " ")
			.trim();

		expect(headerText).toContain("Last updated:");
		expect(headerText).not.toContain("Last updated: 31 December 2026");
	});
});
